///|
fn subject(
  status~ : @oracle.LivingStatus = Unknown,
  consent~ : Bool = false,
  death~ : Bool = false,
  earliest? : Int32,
  latest? : Int32,
  child? : Int32,
  reference~ : Int32 = 2026,
  max_age~ : Int32 = 110,
  mode~ : @oracle.Mode = PublicStrict,
) -> @oracle.LivingInput {
  {
    id: "p",
    status,
    consented_for_family: consent,
    has_death_proof: death,
    birth_earliest_year: earliest,
    birth_latest_year: latest,
    latest_child_birth_year: child,
    reference_year: reference,
    max_age,
    mode,
  }
}

///|
test "exactly 110 is living and 111 is not" {
  assert_true(@oracle.is_living(subject(earliest=1917, latest=1917)))
  assert_true(@oracle.is_living(subject(earliest=1916, latest=1916)))
  assert_false(@oracle.is_living(subject(earliest=1915, latest=1915)))
}

///|
test "missing birth evidence is living" {
  assert_true(@oracle.is_living(subject()))
  // "AFT 1700" does not bound how late the birth was.
  assert_true(@oracle.is_living(subject(earliest=1700)))
}

///|
test "a wide birth range is judged by its latest year" {
  assert_true(@oracle.is_living(subject(earliest=1800, latest=1950)))
  assert_false(@oracle.is_living(subject(earliest=1800, latest=1850)))
}

///|
test "a child bounds an unknown parent birth" {
  // Child in 1927 means a parent born 1915 or earlier: 111 in 2026.
  assert_false(@oracle.is_living(subject(child=1927)))
  assert_true(@oracle.is_living(subject(child=1928)))
  assert_true(@oracle.is_living(subject(child=1980)))
}

///|
test "a child that contradicts the birth year proves nothing" {
  assert_true(
    @oracle.is_living(subject(earliest=1800, latest=1800, child=1980)),
  )
}

///|
test "owner assertions win over dates" {
  assert_true(@oracle.is_living(subject(status=Living, latest=1700)))
  assert_true(@oracle.is_living(subject(status=Living, death=true)))
  assert_false(@oracle.is_living(subject(status=Deceased, latest=2000)))
}

///|
test "death proof settles an unknown or presumed status" {
  assert_false(@oracle.is_living(subject(death=true, latest=2000)))
  assert_false(
    @oracle.is_living(subject(status=Presumed, death=true, latest=2000)),
  )
}

///|
test "consent only counts in family mode" {
  let strict = @oracle.judge_living(subject(status=Living, consent=true))
  assert_false(strict.publishable)
  assert_true(strict.redacted_placeholder)
  let family = @oracle.judge_living(
    subject(status=Living, consent=true, mode=FamilyPasscode),
  )
  assert_true(family.publishable)
  assert_false(family.redacted_placeholder)
  let refused = @oracle.judge_living(
    subject(status=Living, mode=FamilyPasscode),
  )
  assert_false(refused.publishable)
}

///|
/// Every combination of status, evidence, mode and boundary-straddling years.
fn each_input(visit : (@oracle.LivingInput) -> Unit raise) -> Int32 raise {
  let statuses : Array[@oracle.LivingStatus] = [
    Living,
    Deceased,
    Presumed,
    Unknown,
  ]
  let modes : Array[@oracle.Mode] = [PublicStrict, FamilyPasscode]
  let years : Array[Int32?] = [
    None,
    Some(1700),
    Some(1914),
    Some(1915),
    Some(1916),
    Some(1917),
    Some(1928),
    Some(2000),
  ]
  let mut count = 0
  for status in statuses {
    for mode in modes {
      for consent in [false, true] {
        for death in [false, true] {
          for earliest in years {
            for latest in years {
              for child in years {
                visit({
                  ..subject(status~, mode~, consent~, death~),
                  birth_earliest_year: earliest,
                  birth_latest_year: latest,
                  latest_child_birth_year: child,
                })
                count += 1
              }
            }
          }
        }
      }
    }
  }
  count
}

///|
test "property: verdict fields always agree with each other" {
  let count = each_input(input => {
    let v = @oracle.judge_living(input)
    assert_eq(v.redacted_placeholder, !v.publishable)
    if !v.is_living {
      assert_true(v.publishable)
    }
    if v.is_living && input.mode == PublicStrict {
      assert_false(v.publishable)
    }
    if v.is_living && !input.consented_for_family {
      assert_false(v.publishable)
    }
  })
  assert_eq(count, 16384)
}

///|
test "property: time passing never brings anyone back to life" {
  let _ = each_input(input => {
    let mut was_living = true
    for year in 2020..<2045 {
      let living = @oracle.is_living({ ..input, reference_year: year, })
      assert_true(was_living || !living)
      was_living = living
    }
  })
}

///|
test "property: raising the age limit never declares a death" {
  let _ = each_input(input => {
    let mut was_living = false
    for max_age in 100..<125 {
      let living = @oracle.is_living({ ..input, max_age, })
      assert_true(!was_living || living)
      was_living = living
    }
  })
}

///|
test "property: a later possible birth never declares a death" {
  let _ = each_input(input => {
    let mut was_living = false
    // Without a child, whose contradiction rule is deliberately two-sided.
    let input = { ..input, latest_child_birth_year: None, }
    for latest in 1905..<1930 {
      let living = @oracle.is_living({
        ..input,
        birth_latest_year: Some(latest),
      })
      assert_true(!was_living || living)
      was_living = living
    }
  })
}

///|
test "property: consent never changes who is living, only widens family view" {
  let _ = each_input(input => {
    let without = @oracle.judge_living({ ..input, consented_for_family: false, })
    let with_consent = @oracle.judge_living({
      ..input,
      consented_for_family: true,
    })
    assert_eq(without.is_living, with_consent.is_living)
    assert_true(!without.publishable || with_consent.publishable)
  })
}
