///|
#derive(Eq, Debug)
pub(all) enum Sex {
  Male
  Female
  Unspecified
}

///|
/// Year bounds are inclusive. `None` means unbounded on that side.
#derive(Debug)
pub(all) struct PersonDates {
  id : String
  sex : Sex
  birth_earliest : Int32?
  birth_latest : Int32?
  death_earliest : Int32?
  death_latest : Int32?
}

///|
#derive(Eq, Debug)
pub(all) struct ParentEdge {
  parent : String
  child : String
}

///|
#derive(Eq, Debug)
pub(all) enum Finding {
  BirthAfterDeath(String)
  ParentTooYoung(parent~ : String, child~ : String)
  ParentDeadBeforeBirth(parent~ : String, child~ : String)
  ParentCycle(String)
}

///|
/// Wire form of a finding: `CODE|subject|related`.
pub fn Finding::to_wire(self : Finding) -> String {
  match self {
    BirthAfterDeath(id) => "BIRTH_AFTER_DEATH|\{id}|"
    ParentTooYoung(parent~, child~) => "PARENT_TOO_YOUNG|\{parent}|\{child}"
    ParentDeadBeforeBirth(parent~, child~) =>
      "PARENT_DEAD_BEFORE_BIRTH|\{parent}|\{child}"
    ParentCycle(id) => "PARENT_CYCLE|\{id}|"
  }
}

///|
/// `later - earlier` when both years are known.
fn years_between(earlier : Int32?, later : Int32?) -> Int32? {
  match (earlier, later) {
    (Some(a), Some(b)) => Some(b - a)
    _ => None
  }
}

///|
/// Full years a parent may be dead before a child's birth year. A father can
/// die during the pregnancy; an unrecorded sex gets the same benefit of doubt.
fn posthumous_allowance(sex : Sex) -> Int32 {
  match sex {
    Female => 0
    Male | Unspecified => 1
  }
}

///|
/// Can `start` reach itself by following parent-to-child edges?
fn on_cycle(start : String, children : Map[String, Array[String]]) -> Bool {
  let seen : Map[String, Bool] = Map([])
  let pending : Array[String] = [start]
  while pending.pop() is Some(current) {
    for child in children.get(current).unwrap_or([]) {
      if child == start {
        return true
      }
      if !seen.contains(child) {
        seen[child] = true
        pending.push(child)
      }
    }
  }
  false
}

///|
/// Report every contradiction that holds for all readings of the fuzzy dates.
/// Order is people first, then edges, then cycles, each in input order.
pub fn audit_chronology(
  people : Array[PersonDates],
  edges : Array[ParentEdge],
) -> Array[Finding] {
  let findings : Array[Finding] = []
  let by_id : Map[String, PersonDates] = Map([])
  let children : Map[String, Array[String]] = Map([])
  for person in people {
    by_id[person.id] = person
    if years_between(person.death_latest, person.birth_earliest) is Some(gap) &&
      gap > 0 {
      findings.push(BirthAfterDeath(person.id))
    }
  }
  for edge in edges {
    match children.get(edge.parent) {
      Some(list) => list.push(edge.child)
      None => children[edge.parent] = [edge.child]
    }
    guard by_id.get(edge.parent) is Some(parent) &&
      by_id.get(edge.child) is Some(child) else {
      continue
    }
    if years_between(parent.birth_earliest, child.birth_latest) is Some(gap) &&
      gap < MIN_PARENT_AGE {
      findings.push(ParentTooYoung(parent=parent.id, child=child.id))
    }
    if years_between(parent.death_latest, child.birth_earliest) is Some(gap) &&
      gap > posthumous_allowance(parent.sex) {
      findings.push(ParentDeadBeforeBirth(parent=parent.id, child=child.id))
    }
  }
  for person in people {
    if on_cycle(person.id, children) {
      findings.push(ParentCycle(person.id))
    }
  }
  findings
}
