import type { FamilyStory, PrivateArchive, PrivatePerson, PublishedBundle } from "./schema";
import { parseFuzzyDate } from "./dates";
import { emptyArchive, registerPlaces } from "./import-utils";
import { createReviewedText, projectToPublicBundle } from "./privacy";

const timestamp = "2026-01-01T00:00:00.000Z";
const review = (text: string) => createReviewedText(text, "Fictional archive editor", timestamp);
const personId = (slot: number) => "demo_" + slot;
const sourceId = (slot: number) => "register_" + slot;
type Life = [
  slot: number,
  name: string,
  born: number,
  died: number | null,
  town: string,
  occupation: string,
  detail: string,
  record: string,
];

// Invented people, dates and holdings. Slots describe this particular pedigree,
// including two paths back to the same glazier's daughter.
// prettier-ignore
const lives: Life[] = [
  [1,"Ellis Harrow",2014,null,"Chicago","","",""],
  [2,"Arthur Harrow",1982,null,"Milwaukee","","",""],
  [3,"Ruth Lindholm",1985,null,"Chicago","","",""],
  [4,"Miles Harrow",1951,2021,"Chicago","Piano tuner","Miles tucked a tuning slip into each instrument. His last book lists six school pianos rescued after a flood.","Workshop appointment book"],
  [5,"Sylvia Keane",1954,null,"Madison","","",""],
  [6,"Hugo Lindholm",1952,2019,"Chicago","Letterpress printer","Hugo saved the worn copper plates from a shuttered print shop. One bears a glassmaker’s mark in reverse.","Print shop inventory"],
  [7,"Alba Santori",1955,2023,"Cleveland","Library cataloguer","Alba numbered every envelope in the family collection. Her pencil index made it possible to reunite two halves of a torn letter.","Envelope index"],
  [8,"Edwin Harrow",1920,1997,"Chicago","Streetcar mechanic","A pocket calendar lists every night Edwin rode with his father on stakeouts. The entries end abruptly in March 1929.","Pocket calendar"],
  [9,"Marta Weiss",1924,2009,"Milwaukee","Costume cutter","Marta kept a tracing of each dress she made for the lakeside theatre. She drew family trees on the backs.","Theatre pattern folios"],
  [10,"Cormac Keane",1922,1988,"Madison","Surveyor","Cormac mapped the farms of three brothers in green ink and marked the abandoned milk stop where they met each morning.","Survey field book"],
  [11,"Nell Byrne",1925,2011,"Boston","Radio producer","Nell recorded the voices of her aunts singing a dockside counting song. A second voice joins from the kitchen halfway through.","Reel cabinet catalogue"],
  [12,"Floris Lindholm",1921,1994,"Chicago","Glass restorer","Floris taught apprentices to save every offcut. A box marked blue contains a single piece of amber glass wrapped in a Dutch invoice.","Restoration bench notes"],
  [13,"Iris Keller",1925,2001,"St. Louis","Optician","Iris signed her first pair of custom lenses with a tiny star. The same star appears on the back of a school portrait.","Optical shop daybook"],
  [14,"Enzo Santori",1923,1982,"Cleveland","Railway cook","Enzo copied recipes into an old timetable. The first page gives a different surname for his father than the baptismal entry.","Dining car recipe book"],
  [15,"Vera Caro",1926,2014,"Philadelphia","Music teacher","Vera rehearsed a children’s choir in a borrowed bakery loft. Her sheet music carries the baker’s flour stamp.","Choir attendance book"],
  [16,"Silas Harrow",1888,1959,"Philadelphia","Chicago detective","Silas took the night train to Chicago with a new badge and a borrowed coat. His last case file contains a claim ticket for a violin that nobody collected.","Night bureau case ledger"],
  [17,"Ada Finch",1894,1976,"Chicago","Telegraph operator","Ada learned to recognize each operator by the rhythm of a message. Her diary calls one of them the left-handed bird.","Operator’s desk diary"],
  [18,"Anton Weiss",1891,1961,"Heidelberg","Cabinetmaker","Anton brought a folding rule from Baden and measured his first American workshop in both inches and centimetres.","Cabinet shop account book"],
  [19,"Clara Vogel",1895,1973,"Milwaukee","Pattern designer","A stencilled crane links Clara’s pattern books to the wallpaper at the lake hotel.","Hotel paper samples"],
  [20,"Seamus Keane",1890,1968,"Galway","Dairy farmer","Seamus paid for his crossing with a season of peat cutting. His first Wisconsin letter asked for the names of the cows left behind.","Farm correspondence"],
  [21,"Grace Bell",1893,1969,"Madison","Postmistress","Grace saved a cancelled postcard from each county on the northern route.","Postal route album"],
  [22,"Declan Byrne",1891,1952,"Ulster","Shipwright","Declan’s trunk still has two shipping labels, one for Boston and one for a ship that never left port.","Yard pay roll"],
  [23,"Lydia Marsh",1897,1981,"Ipswich","Bookbinder","Lydia bound the first family history with sailcloth from a retired schooner.","Bindery order slips"],
  [24,"Jasper Lindholm",1889,1965,"Amsterdam","Glazier","Jasper crossed with a crate of window patterns. In Chicago he made shop signs for grocers who paid in coffee and cheese.","Window commission book"],
  [25,"Femke Vos",1894,1978,"Utrecht","Botanical illustrator","Femke drew the plants growing through the tram tracks. Her marriage papers name a great-grandmother shared with Jasper.","Marriage enclosure packet"],
  [26,"Bruno Keller",1890,1960,"Schönau","Brewer","Bruno followed a cousin to St. Louis and kept a record of the river temperature beside every batch.","Brew house journal"],
  [27,"Hanna Brandt",1897,1984,"Berlin","Photographer","Hanna’s glass negatives preserve a row of storefronts just before the railway cut through them.","Negative sleeves"],
  [28,"Paolo Santori",1892,1956,"Campagna","Stone carver","Paolo signed the civil register as Enzo’s father. An earlier letter gives a different account, and the timing of his voyage remains uncertain.","Civil family register"],
  [29,"Livia Bosco",1898,1974,"Salerno","Seamstress","Livia carried the family correspondence in a cloth purse stitched inside her coat.","Correspondence bundle"],
  [30,"Matteo Caro",1893,1966,"Lecce","Mosaic setter","A sample board shows the eight kinds of stone Matteo ordered for a station floor in Philadelphia.","Stone supplier invoices"],
  [31,"Elena Riva",1899,1979,"Calabria","Market gardener","Elena traded seeds by post. A little red triangle next to a name meant that a parcel had arrived.","Seed exchange cards"],
  [32,"Edwin Harrow",1859,1936,"London","Typesetter","Edwin set a passenger list for a London printer and found his own name on the last proof.","Printer’s proof sheet"],
  [33,"Jane Reed",1863,1939,"Dorchester","Schoolmistress","Jane’s school register records an entire class leaving to watch the first bicycle race through town.","School attendance register"],
  [36,"Otto Weiss",1861,1928,"Baden","Cooper","Otto marked the barrels sent downriver with two crossed chisels.","Coopers’ tally"],
  [37,"Therese Lang",1864,1940,"Palatinate","Vine grower","Therese noted the first frost in the margin of every harvest account.","Harvest ledger"],
  [40,"Eamon Keane",1860,1931,"Galway","Ferry keeper","Eamon carried the mail free on Sundays. The parish paid him in lamp oil.","Ferry accounts"],
  [41,"Mary Rowan",1866,1943,"Galway","Lace maker","Mary’s sampler carries a reef knot in the corner, a pattern passed down by her aunt.","Lace school roll"],
  [48,"Pieter Lindholm",1857,1924,"Leeuwarden","Window fitter","Pieter numbered the panes before disassembling a chapel window for transport.","Chapel repair account"],
  [49,"Sanne Kok",1862,1934,"Amsterdam","Coffee merchant","Sanne sold a share of her warehouse to pay for the education of her daughters.","Warehouse deed"],
  [50,"Willem Vos",1861,1935,"Utrecht","Canal pilot","Willem learned the route from an older half-brother. Their mother signed both apprenticeship bonds.","Pilot bond"],
  [51,"Geertje Bos",1866,1937,"Utrecht","Paper marbler","Geertje sprinkled her paper with ox gall and used a fork to draw the pattern into feathers.","Paper samples ledger"],
  [52,"Ernst Keller",1860,1920,"Heidelberg","Miller","Ernst bought a second wheel after the town agreed to mend the weir.","Mill lease"],
  [53,"Anna Stein",1864,1938,"Schönau","Innkeeper","Anna accepted a painted sign in settlement of a traveller’s bill.","Inn register"],
  [56,"Luca Santori",1862,1930,"Campagna","Quarry foreman","Luca weighed each cart twice on the steep road to the quarry.","Quarry weigh book"],
  [57,"Rosa Neri",1865,1941,"Salerno","Weaver","Rosa kept the ends of every wedding sash she wove for her sisters.","Weavers’ sample roll"],
  [64,"Philip Harrow",1828,1906,"Sherborne","Map engraver","Philip etched a dotted path across the common and labelled it the way home.","Engraver’s proof"],
  [65,"Anne Wren",1833,1909,"London","Print seller","Anne ran a bookstall under the clock and kept unsold maps for Philip to practise on.","Stall licence"],
  [96,"Joost Lindholm",1826,1898,"Leeuwarden","Barge captain","Joost carried stained glass packed upright in straw on the return journey north.","Canal cargo book"],
  [97,"Marit de Vries",1832,1907,"Utrecht","Glazier’s daughter","Marit signed two marriage contracts four years apart. The same chipped seal ties both families to her father’s shop.","Pair of marriage contracts"],
  [128,"Walter Harrow",1798,1862,"Sherborne","Land agent","Walter marked the disputed field with a paper flap so both boundaries could be seen.","Estate map"],
  [129,"Hester Pike",1803,1878,"Dorset","Bee keeper","Hester paid the autumn rent with a jar of honey from each hive.","Estate rent roll"],
  [192,"Klaas Lindholm",1796,1872,"Friesland","Lock keeper","Klaas counted the migrating geese on days when ice stopped the boats.","Lock journal"],
  [193,"Aafke Smit",1801,1879,"Leeuwarden","Clock cleaner","Aafke was paid to keep the town clock four minutes fast on market mornings.","Clock maintenance bill"],
  [256,"Edwin Harrow",1769,1837,"Dorchester","Land surveyor","A brass compass bears Edwin’s name and the date of his first independent survey.","Apprentice indenture"],
  [384,"Bram Lindholm",1766,1838,"Beulake","Reed cutter","Bram carried the household chest to higher ground before the last inundation. A rent receipt survived inside the lid.","Reed cutting licence"],
  [512,"Isaac Harrow",1742,1811,"Dorset","Stationer","Isaac sold pencils by the dozen to the new surveying school.","Stationer’s journal"],
  [768,"Wouter Lindholm",1738,1805,"Overijssel","Peat trader","Wouter bought rights to cut peat where a church path once crossed the marsh.","Peat concession"],
  [1024,"Giles Harrow",1711,1776,"Dorchester","Saddler","Giles charged a messenger less if he brought news from London.","Saddler’s ledger"],
  [1536,"Hendrik Lindholm",1708,1779,"Utrecht","Tile painter","Hendrik’s boats all carry the same green pennant. Two tiles were recovered from a demolished kitchen.","Kiln register"],
  [2048,"Matthew Harrow",1683,1747,"Sherborne","Clerk","Matthew kept a second copy of every lease in the loft above the stables.","Estate letter book"],
  [3072,"Floris Lindholm",1681,1750,"Amsterdam","Pigment merchant","Floris traded ground cobalt for a share in a barge headed east.","Pigment stock list"],
  [4096,"Nathaniel Harrow",1653,1720,"Sherborne","Wool factor","Nathaniel’s mark appears on a cloth bale seized in a dispute over port dues.","Customs petition"],
  [6144,"Arent Lindholm",1652,1726,"Amsterdam","Glass cutter","Arent paid a fine for keeping a furnace lit past curfew.","Guild fine book"],
  [8192,"Tobias Harrow",1625,1690,"Dorchester","Scrivener","Tobias copied his father’s speeches into the back of a rent book. Three leaves were later cut out.","Household rent book"],
  [12288,"Pieter Lindholm",1622,1689,"Amsterdam","Glass painter","In the Dutch Golden Age, Pieter painted a blue heron on a merchant’s window. The invoice charged separately for the bird’s yellow eye.","Glaziers’ commission roll"],
  [16384,"Rowland Harrow",1594,1659,"Sherborne","Member of Parliament","Elected to the English Parliament in the 1620s, Rowland carried a petition for Dorset cloth workers. His account lists more money for horse feed than lodging.","Borough election return"],
  [24576,"Dirk Lindholm",1592,1651,"Utrecht","Lead worker","Dirk cut the strips of lead that held his son’s first painted panels together.","Lead merchant’s tally"],
  [32768,"Gilbert Harrow",1568,1636,"Dorset","Cloth merchant","Gilbert pressed a thistle into the wax on his first surviving contract. His son used the same seal in Parliament.","Wool guild admission roll"],
  [49152,"Jan Lindholm",1570,1633,"Utrecht","Kiln builder","Jan was paid in bricks and rye for rebuilding a furnace beside the canal.","Kiln builder’s contract"],
];

const moves: [number, number, string][] = [
  [4, 1978, "Milwaukee"],
  [7, 1979, "Chicago"],
  [9, 1946, "Chicago"],
  [11, 1947, "Madison"],
  [13, 1948, "Chicago"],
  [14, 1949, "Chicago"],
  [15, 1951, "Chicago"],
  [16, 1911, "Chicago"],
  [18, 1913, "Milwaukee"],
  [20, 1912, "Madison"],
  [22, 1914, "Boston"],
  [23, 1919, "Boston"],
  [24, 1912, "Rotterdam"],
  [24, 1913, "New York City"],
  [24, 1914, "Chicago"],
  [25, 1916, "Chicago"],
  [26, 1911, "St. Louis"],
  [27, 1918, "St. Louis"],
  [28, 1922, "Cleveland"],
  [29, 1921, "Cleveland"],
  [30, 1916, "Philadelphia"],
  [31, 1917, "Philadelphia"],
  [32, 1882, "Liverpool"],
  [32, 1883, "Philadelphia"],
  [33, 1884, "Philadelphia"],
  [48, 1883, "Amsterdam"],
  [64, 1853, "London"],
  [384, 1777, "Leeuwarden"],
];

const leads: [number, string, string][] = [
  [
    16,
    "Who claimed the violin after the detective stopped writing?",
    "Compare the claim ticket’s torn edge with the carbon copies in the railway lost-property book for March 1929.",
  ],
  [
    28,
    "Could Paolo have been in Cleveland when Enzo was conceived?",
    "Locate the crew discharge list for the winter sailing and compare it with the dates in Livia’s letters.",
  ],
  [
    12288,
    "Where did the heron window go when the canal house was sold?",
    "Look for a blue bird and a separately priced yellow eye in the buyer’s room-by-room inventory.",
  ],
  [
    16384,
    "Which weavers signed Rowland’s petition?",
    "Check the loose endorsements in the borough chest against the marks in the wool guild roll.",
  ],
  [
    384,
    "Was the chest the only object saved from Beulake?",
    "Read the reverse of Bram’s relief application under raking light for a list of salvaged goods.",
  ],
  [
    17,
    "Who was the operator Ada called the left-handed bird?",
    "Match her night shifts to the relief operators in the western division payroll.",
  ],
  [
    22,
    "Why did Declan have tickets for two voyages?",
    "Compare cancelled berths in the agent’s ledger with the shipyard’s last pay packet.",
  ],
  [
    97,
    "Did Marit carry the chipped seal into a third household?",
    "Search Utrecht guardianship deeds for a third impression beside the names of the two sons.",
  ],
  [
    8192,
    "Who removed the three leaves from Tobias’s book?",
    "Compare the watermarks on the loose speeches in the estate packet with the remaining stubs.",
  ],
  [
    6,
    "Why is the glazier’s mark reversed on a Chicago printing plate?",
    "Find a surviving print from the plate and compare it with the packing labels on Jasper’s crate.",
  ],
  [
    32768,
    "Where did Gilbert serve his apprenticeship?",
    "Trace the thistle mark in the earlier account books of cloth merchants across Dorset.",
  ],
];

export function createDemoArchive(): PrivateArchive {
  const archive = emptyArchive("harrow-lindholm", "The Harrow–Lindholm Research Archive");
  archive.generatedAt = timestamp;
  archive.subtitle =
    "A fictional family history in sixteen generations, from the Dorset wool trade to the shores of Lake Michigan.";
  archive.probandId = personId(1);
  archive.mysteries = [];
  const place = registerPlaces(archive);
  const bySlot = new Map<number, PrivatePerson>();
  for (const [slot, displayName, born, died, town, occupation, detail, record] of lives) {
    const generation = Math.floor(Math.log2(slot)) + 1;
    const branch =
      slot === 1
        ? undefined
        : Math.floor(slot / 2 ** (generation - 2)) === 2
          ? "Harrow"
          : "Lindholm";
    const sourceIds = died ? [sourceId(slot)] : [];
    const birth = parseFuzzyDate(String(born)),
      birthPlaceId = place(town);
    const p: PrivatePerson = {
      id: personId(slot),
      generation,
      ahnentafel: slot,
      branch,
      displayName,
      givenName: displayName.split(" ")[0],
      surname: displayName.slice(displayName.indexOf(" ") + 1),
      sex: slot === 1 ? "U" : slot % 2 ? "F" : "M",
      birth,
      birthPlaceId,
      occupation,
      livingStatus: died ? "deceased" : "living",
      researchStatus: died ? "complete" : "living",
      epistemic:
        slot === 28
          ? "disputed"
          : born < 1720
            ? "strongly_supported"
            : born < 1880
              ? "documented"
              : "verified",
      confidence: slot === 28 ? "low" : born < 1720 ? "medium" : "high",
      sourceIds,
      publicSummary: detail ? review(detail) : undefined,
    };
    bySlot.set(slot, p);
    archive.people.push(p);
    if (!died) continue;
    archive.sources.push({
      id: sourceIds[0]!,
      title: record,
      personIds: [p.id],
      tier: "direct",
      archive: "Harrow–Lindholm fictional collection",
      citation: record + ", " + town + ", folio " + slot + " (fictional).",
    });
    archive.events.push({
      id: "birth_" + slot,
      personIds: [p.id],
      kind: "birth",
      date: birth,
      placeId: birthPlaceId,
      epistemic: p.epistemic,
      sourceIds,
    });
    p.deathPlaceId = birthPlaceId;
    for (const [traveller, year, city] of moves)
      if (traveller === slot) {
        p.deathPlaceId = place(city);
        archive.events.push({
          id: "move_" + slot + "_" + year,
          kind: "migration",
          personIds: [p.id],
          date: parseFuzzyDate(String(year)),
          placeId: p.deathPlaceId,
          epistemic: "documented",
          sourceIds,
        });
      }
    p.death = parseFuzzyDate(String(died));
    archive.events.push({
      id: "death_" + slot,
      personIds: [p.id],
      kind: "death",
      date: p.death,
      placeId: p.deathPlaceId,
      epistemic: "documented",
      sourceIds,
    });
  }
  function link(parent: number, child: number) {
    const p = bySlot.get(parent)!;
    archive.relationships.push({
      id: "kin_" + parent + "_" + child,
      fromId: p.id,
      toId: personId(child),
      kind: "biological_parent",
      epistemic: p.epistemic,
      sourceIds: p.sourceIds,
    });
  }
  for (const slot of bySlot.keys()) {
    if (slot !== 1) link(slot, Math.floor(slot / 2));
    if (slot % 2 === 0 && bySlot.has(slot + 1))
      archive.relationships.push({
        id: "pair_" + slot,
        kind: "spouse",
        fromId: personId(slot),
        toId: personId(slot + 1),
        epistemic: "documented",
      });
  }
  link(97, 50);
  for (const [i, [slot, prompt, whatWouldUnlock]] of leads.entries()) {
    const p = bySlot.get(slot)!;
    p.researchStatus = i % 3 === 0 ? "cold" : "partial";
    p.warmWith = whatWouldUnlock;
    p.reviewedWarmWith = review(whatWouldUnlock);
    archive.mysteries.push({
      id: "m_" + p.id,
      personId: p.id,
      personName: p.displayName,
      generation: p.generation,
      branch: p.branch,
      prompt,
      reviewedPrompt: review(prompt),
      whatWouldUnlock,
      priority: p.researchStatus === "cold" ? "high" : "medium",
    });
  }
  function contradiction(
    slot: number,
    title: string,
    claim: string,
    resolution: string,
    open = false,
  ) {
    const p = bySlot.get(slot)!;
    p.contradictions = [
      {
        id: "claim_" + slot,
        title,
        claim,
        resolution,
        reviewedClaim: review(claim),
        reviewedResolution: review(resolution),
        status: open ? "open" : "resolved",
        sourceIds: p.sourceIds,
      },
    ];
  }
  contradiction(
    28,
    "Disputed paternity",
    "The civil register names Paolo, but a letter puts him at sea.",
    "The legal relationship is recorded. Biological paternity remains disputed pending the discharge list.",
    true,
  );
  contradiction(
    32,
    "Two men called Edwin",
    "The streetcar mechanic was credited with setting type in London.",
    "The printer’s proof predates the mechanic’s birth by decades. His grandfather signed it in the same narrow hand as the passenger list.",
  );
  contradiction(
    97,
    "One woman, two signatures",
    "The two marriage packets appeared to describe sisters.",
    "The chipped seal and the same parish entry identify one woman in both contracts. Her sons were half-brothers.",
  );
  contradiction(
    12288,
    "A painter or a merchant?",
    "A pigment dealer was credited with painting the heron.",
    "The invoice records Pieter’s labour separately. The dealer supplied blue glass and received a smaller fee.",
  );

  function story(
    tag: FamilyStory["tag"],
    title: string,
    subtitle: string,
    era: string,
    region: string,
    slots: number[],
    summary: string,
    body: string,
  ) {
    const people = slots.map((n) => bySlot.get(n)!);
    const protagonist = people[0]!;
    protagonist.tags = [tag];
    protagonist.notableHighlight = subtitle;
    protagonist.reviewedHighlight = review(subtitle);
    archive.stories.push({
      id: "story_" + slots[0],
      title,
      subtitle,
      tag,
      era,
      region,
      summary,
      body,
      reviewedSummary: review(summary),
      reviewedBody: review(body),
      personIds: people.map((p) => p.id),
      placeIds: [...new Set(people.map((p) => p.birthPlaceId!))],
      citations: slots.map(sourceId),
    });
  }
  story(
    "mystery",
    "The violin in locker nine",
    "A detective’s last receipt",
    "1929",
    "Chicago",
    [16, 8, 17],
    "Silas Harrow brought home half a claim ticket and stopped taking his son out on the night train.",
    "On the first Saturday in March, Edwin marked a little train in his calendar. Every Saturday after that is blank. Inside the cover he tucked half a baggage ticket. His father had written one word on it in blue pencil.\n\nViolin.\n\nThe bureau ledger records a case without an instrument. Ada’s telegraph diary records an instrument without a case. Both give locker nine. If the railway kept its carbons, the missing half of that ticket may finally have a name.",
  );
  story(
    "historical-figure",
    "A voice for the weavers",
    "A Dorset cloth petition reaches Parliament",
    "1620s",
    "Dorset and London",
    [16384, 8192, 32768],
    "Rowland Harrow’s account of a journey to Parliament starts with the price of oats.",
    "Rowland was a cloth merchant’s son and a Member of Parliament. He rode east carrying a petition sealed with his father’s thistle. The return gives the borough and the election year. His expenses give the weather, the lame horse and the price of a dry bed.\n\nHis son Tobias copied the speeches into a rent book. The cloth workers’ names may still be on the folded back of the petition.",
  );
  story(
    "discovery",
    "A yellow eye for a blue heron",
    "The glass painter’s smallest charge",
    "1658",
    "Amsterdam",
    [12288, 24576, 6144],
    "A line at the foot of an invoice put a Dutch Golden Age window back in Pieter Lindholm’s hands.",
    "The workshop bought blue glass by the sheet. Yellow was different. Pieter needed a piece no larger than a grain of barley for the heron’s eye. He charged for it on its own line, underneath the fee for painting the feathers.\n\nHis father’s account for lead gives the window’s dimensions. Together the two scraps describe a bird nobody in the family has seen for three centuries.",
  );
  story(
    "migration",
    "Packed upright in straw",
    "Three ports and a crate of patterns",
    "1912–1914",
    "Amsterdam to Chicago",
    [24, 48, 96],
    "Jasper Lindholm packed his window patterns the way his grandfather had packed glass on a canal barge.",
    "The crate left Amsterdam by barge. In Rotterdam it acquired a customs stamp, in New York a deep split and in Chicago a second life as a workbench. A list of the missing patterns survives under the lid. Jasper replaced them by drawing the streets around his new shop.",
  );
  story(
    "myth-busted",
    "The seal with a missing tooth",
    "Two branches meet in Utrecht",
    "1850s",
    "Utrecht",
    [97, 48, 50, 24, 25],
    "Two contracts and one damaged seal explain a case of pedigree collapse.",
    "One clerk wrote Marit. The other wrote Margriet. Both pressed a seal with a chip at the rim. The parish register supplies the rest of the answer. Pieter and Willem shared a mother, and their children Jasper and Femke were half first cousins. Follow either branch far enough and the tree returns to Marit.",
  );
  story(
    "namesake",
    "Three Edwins and a compass",
    "A name carried across the Atlantic",
    "1769–1997",
    "Dorset to Chicago",
    [8, 32, 256],
    "A surveyor, a typesetter and a streetcar mechanic each carried the name Edwin Harrow.",
    "The first Edwin measured fields. The second set the names of passengers in lead. The third kept Chicago moving. Only the surveyor could have commissioned the engraved compass, but an inventory of the mechanic’s tools places it in his coat pocket two centuries later.",
  );
  story(
    "mystery",
    "The other name in the timetable",
    "A question of paternity",
    "1922–1923",
    "Campagna and Cleveland",
    [14, 28, 29],
    "A cook’s notebook and a civil register disagree about Enzo’s father.",
    "Paolo signed the register. Livia kept a letter that put him at sea at the crucial time. Years later Enzo wrote a different surname on the first page of his recipe book. The archive keeps both accounts and marks the biological link as disputed. The next place to look is the crew discharge list.",
  );
  return archive;
}

export function createDemoBundle(): PublishedBundle {
  return projectToPublicBundle(createDemoArchive(), { mode: "public-strict", referenceYear: 2026 });
}
