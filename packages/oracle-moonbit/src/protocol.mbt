///|
/// The payload was malformed. The runner reports it and exits non-zero.
#derive(Debug)
pub(all) suberror ProtocolError {
  ProtocolError(String)
}

///|
fn[T] fail_line(number : Int32, why : String) -> T raise ProtocolError {
  raise ProtocolError("line \{number}: \{why}")
}

///|
/// An optional year: empty, or 1 to 4 ASCII digits. Nothing else is accepted.
fn parse_year(text : String, number : Int32) -> Int32? raise ProtocolError {
  if text.is_empty() {
    return None
  }
  if text.length() > 4 {
    fail_line(number, "year out of range")
  }
  let mut value = 0
  for c in text {
    guard c is ('0'..<='9') else { fail_line(number, "year is not a number") }
    value = value * 10 + (c.to_int() - 48)
  }
  Some(value)
}

///|
fn require_year(text : String, number : Int32) -> Int32 raise ProtocolError {
  match parse_year(text, number) {
    Some(year) => year
    None => fail_line(number, "missing number")
  }
}

///|
fn require_id(text : String, number : Int32) -> String raise ProtocolError {
  if text.is_empty() {
    fail_line(number, "missing id")
  }
  text
}

///|
fn parse_flag(text : String, number : Int32) -> Bool raise ProtocolError {
  match text {
    "0" => false
    "1" => true
    _ => fail_line(number, "flag must be 0 or 1")
  }
}

///|
fn parse_living(
  f : Array[String],
  number : Int32,
) -> LivingInput raise ProtocolError {
  if f.length() != 11 {
    fail_line(number, "L needs 11 fields")
  }
  {
    id: require_id(f[1], number),
    status: match f[2] {
      "living" => Living
      "deceased" => Deceased
      "presumed_living" => Presumed
      "unknown" => Unknown
      _ => fail_line(number, "unknown living status")
    },
    consented_for_family: parse_flag(f[3], number),
    has_death_proof: parse_flag(f[4], number),
    birth_earliest_year: parse_year(f[5], number),
    birth_latest_year: parse_year(f[6], number),
    latest_child_birth_year: parse_year(f[7], number),
    reference_year: require_year(f[8], number),
    max_age: require_year(f[9], number),
    mode: match f[10] {
      "public-strict" => PublicStrict
      "family-passcode" => FamilyPasscode
      _ => fail_line(number, "unknown mode")
    },
  }
}

///|
fn parse_person(
  f : Array[String],
  number : Int32,
) -> PersonDates raise ProtocolError {
  if f.length() != 7 {
    fail_line(number, "P needs 7 fields")
  }
  {
    id: require_id(f[1], number),
    sex: match f[2] {
      "M" => Male
      "F" => Female
      "U" => Unspecified
      _ => fail_line(number, "unknown sex")
    },
    birth_earliest: parse_year(f[3], number),
    birth_latest: parse_year(f[4], number),
    death_earliest: parse_year(f[5], number),
    death_latest: parse_year(f[6], number),
  }
}

///|
/// Evaluate a payload and return one output line per verdict.
///
/// Input, one record per line, fields separated by `|`, unknown years empty:
///
/// ```text
/// L|id|status|consent|deathProof|birthEarliest|birthLatest|latestChildBirth|referenceYear|maxAge|mode
/// A|caseId                                        start a chronology case
/// P|id|sex|birthEarliest|birthLatest|deathEarliest|deathLatest
/// E|parentId|childId
/// Z                                               end the case and audit it
/// ```
///
/// Output: `L|id|living|publishable|redacted`, `F|caseId|CODE|subject|related`,
/// `Z|caseId|findingCount`, then `END|recordCount`, where records are L lines
/// plus chronology cases. A caller must see `END` to trust the output.
pub fn evaluate(lines : Array[String]) -> Array[String] raise ProtocolError {
  let out : Array[String] = []
  let mut records = 0
  let mut open_case : String? = None
  let mut people : Array[PersonDates] = []
  let mut edges : Array[ParentEdge] = []
  let known : Map[String, Bool] = Map([])
  for i, raw in lines {
    let number = i + 1
    let line = raw.trim_end(chars="\r").to_owned()
    if line.is_empty() {
      continue
    }
    let f = line.split("|").map(part => part.to_owned()).collect()
    match f[0] {
      "L" => {
        if open_case is Some(_) {
          fail_line(number, "L inside a chronology case")
        }
        let input = parse_living(f, number)
        let v = judge_living(input)
        out.push(
          "L|\{input.id}|\{v.is_living}|\{v.publishable}|\{v.redacted_placeholder}",
        )
        records += 1
      }
      "A" => {
        if open_case is Some(_) || f.length() != 2 {
          fail_line(number, "bad case start")
        }
        open_case = Some(require_id(f[1], number))
        people = []
        edges = []
        known.clear()
      }
      "P" => {
        if open_case is None {
          fail_line(number, "P outside a chronology case")
        }
        let person = parse_person(f, number)
        if known.contains(person.id) {
          fail_line(number, "duplicate person")
        }
        known[person.id] = true
        people.push(person)
      }
      "E" => {
        if open_case is None || f.length() != 3 {
          fail_line(number, "bad parent edge")
        }
        if !known.contains(f[1]) || !known.contains(f[2]) {
          fail_line(number, "edge names an unknown person")
        }
        edges.push({ parent: f[1], child: f[2], })
      }
      "Z" => {
        guard open_case is Some(id) && f.length() == 1 else {
          fail_line(number, "bad case end")
        }
        let findings = audit_chronology(people, edges)
        for finding in findings {
          out.push("F|\{id}|\{finding.to_wire()}")
        }
        out.push("Z|\{id}|\{findings.length()}")
        records += 1
        open_case = None
      }
      _ => fail_line(number, "unknown record type")
    }
  }
  if open_case is Some(_) {
    fail_line(lines.length(), "chronology case never ended")
  }
  if records == 0 {
    fail_line(0, "empty payload")
  }
  out.push("END|\{records}")
  out
}
