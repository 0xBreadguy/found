///|
fn run(lines : Array[String]) -> String {
  @oracle.evaluate(lines).join("\n") catch {
    ProtocolError(why) => "ERR \{why}"
  }
}

///|
test "mixed payload" {
  inspect(
    run([
      "L|a|unknown|0|0|1915|1915||2026|110|public-strict", "", "A|case", "P|p|M|1900|1900||",
      "P|c|F|1905|1905||\r", "E|p|c", "Z", "L|b|living|1|0||||2026|110|family-passcode",
    ]),
    content=(
      #|L|a|false|true|false
      #|F|case|PARENT_TOO_YOUNG|p|c
      #|Z|case|1
      #|L|b|true|true|false
      #|END|3
    ),
  )
}

///|
test "cases do not leak people or edges into each other" {
  inspect(
    run(["A|1", "P|a|U||||", "E|a|a", "Z", "A|2", "P|a|U||||", "Z"]),
    content=(
      #|F|1|PARENT_CYCLE|a|
      #|Z|1|1
      #|Z|2|0
      #|END|2
    ),
  )
}

///|
test "malformed payloads are refused" {
  let bad = [
    [],
    [""],
    ["Q|x"],
    ["L|a|unknown|0|0|1915|1915||2026|110"],
    ["L||unknown|0|0|||| 2026|110|public-strict"],
    ["L|a|dead|0|0||||2026|110|public-strict"],
    ["L|a|unknown|yes|0||||2026|110|public-strict"],
    ["L|a|unknown|0|0|19x5|||2026|110|public-strict"],
    ["L|a|unknown|0|0|-100|||2026|110|public-strict"],
    ["L|a|unknown|0|0|99999|||2026|110|public-strict"],
    ["L|a|unknown|0|0|||||110|public-strict"],
    ["L|a|unknown|0|0||||2026|110|public"],
    ["A|1"],
    ["A|1", "A|2"],
    ["Z"],
    ["P|a|M||||"],
    ["E|a|b"],
    ["A|1", "P|a|M||||", "P|a|M||||", "Z"],
    ["A|1", "P|a|M||||", "E|a|b", "Z"],
    ["A|1", "L|a|living|0|0||||2026|110|public-strict", "Z"],
  ]
  for lines in bad {
    assert_true(run(lines).has_prefix("ERR "))
  }
}
