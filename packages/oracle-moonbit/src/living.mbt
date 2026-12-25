///|
/// Status recorded by the archive owner. `Presumed` and `Unknown` are claims
/// about missing evidence, so evidence can overturn them; `Living` and
/// `Deceased` are assertions and cannot be overturned here.
#derive(Eq, Debug)
pub(all) enum LivingStatus {
  Living
  Deceased
  Presumed
  Unknown
}

///|
#derive(Eq, Debug)
pub(all) enum Mode {
  PublicStrict
  FamilyPasscode
}

///|
#derive(Debug)
pub(all) struct LivingInput {
  id : String
  status : LivingStatus
  consented_for_family : Bool
  has_death_proof : Bool
  birth_earliest_year : Int32?
  birth_latest_year : Int32?
  latest_child_birth_year : Int32?
  reference_year : Int32
  max_age : Int32
  mode : Mode
}

///|
#derive(Eq, Debug)
pub(all) struct LivingVerdict {
  is_living : Bool
  publishable : Bool
  redacted_placeholder : Bool
}

///|
/// Youngest age at which this oracle accepts someone as a biological parent.
pub const MIN_PARENT_AGE : Int32 = 12

///|
/// Latest year the person can have been born, or `None` when nothing bounds it.
///
/// An earliest year alone ("AFT 1850") is not an upper bound. A child bounds
/// the parent's birth only when the parent's own latest birth year is missing.
fn latest_possible_birth(input : LivingInput) -> Int32? {
  match (input.birth_latest_year, input.birth_earliest_year) {
    // An inverted range is bad data; the later bound keeps the person younger.
    (Some(latest), Some(earliest)) =>
      Some(if earliest > latest { earliest } else { latest })
    (Some(latest), None) => Some(latest)
    (None, _) =>
      match input.latest_child_birth_year {
        Some(child) => {
          let bound = child - MIN_PARENT_AGE
          match input.birth_earliest_year {
            Some(earliest) if earliest > bound => Some(earliest)
            _ => Some(bound)
          }
        }
        None => None
      }
  }
}

///|
/// True only when every reading of the dates puts the person past `max_age`.
fn past_max_age(input : LivingInput) -> Bool {
  match latest_possible_birth(input) {
    None => false
    Some(birth) => {
      // A child born after the parent would have passed max_age means the two
      // dates contradict each other, so neither may prove a death.
      let contradicted = match input.latest_child_birth_year {
        Some(child) => child - birth > input.max_age
        None => false
      }
      !contradicted && input.reference_year - birth > input.max_age
    }
  }
}

///|
pub fn is_living(input : LivingInput) -> Bool {
  match input.status {
    Living => true
    Deceased => false
    Presumed | Unknown => !(input.has_death_proof || past_max_age(input))
  }
}

///|
/// Decide whether a person is living and whether their record may be published.
/// Missing or contradictory evidence always resolves to living.
pub fn judge_living(input : LivingInput) -> LivingVerdict {
  let living = is_living(input)
  let publishable = !living ||
    (input.mode == FamilyPasscode && input.consented_for_family)
  { is_living: living, publishable, redacted_placeholder: !publishable, }
}
