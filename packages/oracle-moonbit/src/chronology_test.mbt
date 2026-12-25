///|
fn person(
  id : String,
  sex~ : @oracle.Sex = Male,
  birth? : (Int32, Int32),
  death? : (Int32, Int32),
) -> @oracle.PersonDates {
  {
    id,
    sex,
    birth_earliest: birth.map(b => b.0),
    birth_latest: birth.map(b => b.1),
    death_earliest: death.map(d => d.0),
    death_latest: death.map(d => d.1),
  }
}

///|
fn wire(
  people : Array[@oracle.PersonDates],
  edges : Array[(String, String)],
) -> String {
  @oracle.audit_chronology(people, edges.map(e => { parent: e.0, child: e.1, }))
  .map(f => f.to_wire())
  .join(";")
}

///|
test "birth after death needs every reading to contradict" {
  inspect(
    wire([person("a", birth=(1901, 1901), death=(1900, 1900))], []),
    content="BIRTH_AFTER_DEATH|a|",
  )
  assert_eq(wire([person("a", birth=(1900, 1900), death=(1900, 1900))], []), "")
  assert_eq(wire([person("a", birth=(1895, 1905), death=(1900, 1900))], []), "")
  assert_eq(wire([person("a", birth=(1901, 1901))], []), "")
}

///|
test "parent younger than 12" {
  let parent = person("p", birth=(1900, 1900))
  inspect(
    wire([parent, person("c", birth=(1911, 1911))], [("p", "c")]),
    content="PARENT_TOO_YOUNG|p|c",
  )
  assert_eq(wire([parent, person("c", birth=(1912, 1912))], [("p", "c")]), "")
  // Parent born after the child.
  inspect(
    wire([parent, person("c", birth=(1880, 1880))], [("p", "c")]),
    content="PARENT_TOO_YOUNG|p|c",
  )
  // "ABT 1911" may be 1913.
  assert_eq(wire([parent, person("c", birth=(1909, 1913))], [("p", "c")]), "")
}

///|
test "parent dead before the birth" {
  let child = person("c", birth=(1902, 1902))
  let dead_in = (year, sex) => {
    person("p", sex~, birth=(1870, 1870), death=(year, year))
  }
  let run = parent => wire([parent, child], [("p", "c")])
  assert_eq(run(dead_in(1902, Female)), "")
  assert_eq(run(dead_in(1901, Female)), "PARENT_DEAD_BEFORE_BIRTH|p|c")
  assert_eq(run(dead_in(1901, Male)), "")
  assert_eq(run(dead_in(1900, Male)), "PARENT_DEAD_BEFORE_BIRTH|p|c")
  assert_eq(run(dead_in(1901, Unspecified)), "")
  assert_eq(run(dead_in(1900, Unspecified)), "PARENT_DEAD_BEFORE_BIRTH|p|c")
}

///|
test "cycles name only the people on them" {
  let people = ["a", "b", "c", "d"].map(id => person(id))
  // d hangs off the cycle a -> b -> c -> a.
  inspect(
    wire(people, [("a", "b"), ("b", "c"), ("c", "a"), ("c", "d")]),
    content="PARENT_CYCLE|a|;PARENT_CYCLE|b|;PARENT_CYCLE|c|",
  )
  inspect(wire([person("a")], [("a", "a")]), content="PARENT_CYCLE|a|")
}

///|
test "a diamond is not a cycle" {
  let people = ["a", "b", "c", "d"].map(id => person(id))
  assert_eq(wire(people, [("a", "b"), ("a", "c"), ("b", "d"), ("c", "d")]), "")
}

///|
test "property: every graph on 3 people matches a transitive closure" {
  let ids = ["a", "b", "c"]
  let people = ids.map(id => person(id))
  for bits in 0..<512 {
    let edges : Array[(String, String)] = []
    let reach = Array::make(9, false)
    for i in 0..<9 {
      if ((bits >> i) & 1) == 1 {
        edges.push((ids[i / 3], ids[i % 3]))
        reach[i] = true
      }
    }
    for k in 0..<3 {
      for i in 0..<3 {
        for j in 0..<3 {
          if reach[i * 3 + k] && reach[k * 3 + j] {
            reach[i * 3 + j] = true
          }
        }
      }
    }
    let expected : Array[String] = []
    for i in 0..<3 {
      if reach[i * 4] {
        expected.push("PARENT_CYCLE|\{ids[i]}|")
      }
    }
    assert_eq(wire(people, edges), expected.join(";"))
  }
}

///|
test "property: widening a date range never adds a finding" {
  for parent_birth in 1890..<1896 {
    for child_birth in 1900..<1910 {
      for slack in 0..<8 {
        let run = s => {
          @oracle.audit_chronology(
            [
              person(
                "p",
                birth=(parent_birth - s, parent_birth + s),
                death=(1901 - s, 1901 + s),
              ),
              person("c", birth=(child_birth - s, child_birth + s)),
            ],
            [{ parent: "p", child: "c", }],
          )
        }
        let narrow = run(slack)
        for finding in run(slack + 1) {
          assert_true(narrow.contains(finding))
        }
      }
    }
  }
}
