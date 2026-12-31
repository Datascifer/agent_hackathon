import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { EDITABLE, EVALUATION, LABELS, TRAINING } from '../../docs/data.mjs';

const categoryIds = ['streetlight', 'parks', 'sanitation', 'roads', 'water'];
if ([...categoryIds, 'unsure'].join(',') !== Object.keys(LABELS).join(',')) {
  throw new Error('The demo category list has changed. Update the pilot label mapping.');
}
const prefix = 'Route this NYC-style 311 request to one of these services. ' +
  'Return exactly one lowercase ID: streetlight (streetlight repair), parks (parks maintenance), ' +
  'sanitation (trash collection), roads (pothole repair), water (water and sewer), ' +
  'or unsure (unclear or outside these services).\n\nRequest: ';

// Change training examples with wording particularly close to a public test question.
const rewritten = new Map(Object.entries({
  'repair-1': 'The city lamp beside the delivery entrance never illuminates the sidewalk.',
  'repair-2': 'Pedestrians are walking in darkness beneath the failed municipal lamp at the junction.',
  'repair-3': 'On the walk home, the bulb on the freestanding curbside fixture was dead again.',
  'streetlight-6': 'The street fixture that lights the pedestrian island is dead.',
  'parks-5': 'Please repair the cracked chute on the city playground equipment.',
  'sanitation-1': 'The collection crew drove past the set-out bins on Tuesday without emptying them.',
  'sanitation-2': 'Municipal waste pickup skipped every address on the south side yesterday.',
  'sanitation-25': 'Please send the recycling pickup back for the paper and bottles the crew overlooked.',
  'roads-1': 'Drivers are steering around a cavity in the asphalt shoulder.',
  'roads-13': 'The roadway surface has broken away next to the painted shoulder line.',
}));

const routingScenarios = {
  streetlight: [
    'An overhead lamp turns itself off every twenty seconds.',
    'The descending ramp is dark because the city lamp above it failed.',
    'A street lamp emits a dim orange pulse instead of its usual steady light.',
    'Half the fixtures on the median lack working bulbs.',
    'A new bulb is needed in the municipal light outside the clinic.',
    'The light on the public lamp pole has been cycling since the storm.',
    'A roadway light is pointed into the sky after its mounting shifted.',
    'The diffuser on a curbside lamp is hanging by one clip.',
    'The city street fixture is stuck on through daylight hours.',
    'The street fixture is intact but has no working light at dusk.',
    'A newly replaced lamppost does not switch on with its neighbors.',
    'Several pedestrian-route lamps are too dim to illuminate the pavement.',
    'The glass housing on a city lamp is cracked and no light comes through.',
    'A street lamp flashes rapidly for the first hour after dark.',
    'The public lighting pole at the end of the block needs a new bulb.',
  ],
  parks: [
    'A handrail is loose on the steps to the park overlook.',
    'The bleacher seat at the recreation field has a splintered board.',
    'The park chess table has come loose from its pedestal.',
    'There is a torn seam on the public splash-pad surface.',
    'A park sign has fallen off its mounting post.',
    'The public bocce court has a damaged boundary board.',
    'A wheel is missing from the rolling gate at a park entrance.',
    'The park’s climbing frame has a handhold that spins.',
    'The playground’s rubber mat has lifted under the jungle gym.',
    'Park staff need to clear a fallen tree from the picnic lawn.',
    'The backrest on a park bench is loose enough to move by hand.',
    'The public handball court has a broken section of fence.',
    'The community park footbridge has a loose plank.',
    'Several screws are sticking out of a wooden park playhouse.',
    'A volleyball post came out of the ground at the recreation field.',
  ],
  sanitation: [
    'The collection crew emptied the other trash carts and left ours untouched.',
    'Nobody has collected the bundle of paper set out for recycling.',
    'All four garbage carts still have their contents after the routine pickup.',
    'The collection truck took one cart but missed our second cart.',
    'The bags from yesterday’s scheduled pickup are still at the building entrance.',
    'The scheduled compost collection skipped the whole row of houses.',
    'Residents put recycling out on time and the collection crew never came.',
    'The sanitation crew missed the alley behind our building again.',
    'Please arrange collection of the covered trash cart left behind this morning.',
    'The building’s recycling container remains unemptied after the truck visit.',
    'The crew skipped the correctly set-out metal and glass recycling.',
    'The regular garbage collection missed every address on this side of the avenue.',
    'The holiday collection truck left our bundled cardboard behind.',
    'Our green organics cart still needs its scheduled emptying.',
    'The sanitation truck passed the trash pickup point without stopping.',
  ],
  roads: [
    'A circular hole has worn through the blacktop at the approach to the signal.',
    'The road patch beside the curb lane has sunk into a sharp-edged depression.',
    'The surface of the right-turn pocket has cracked into a sizeable hole.',
    'A section of blacktop fell away, leaving a hole that jolts passing buses.',
    'There is a patch of missing asphalt across the center stripe.',
    'A sunken hole on the access road is catching the wheels of bicycles.',
    'The roadway has a new cavity where a patch broke up during the freeze.',
    'Cars bottom out on a deep defect in the asphalt at the turn.',
    'The wheel tracks in the travel lane contain several open potholes.',
    'A round hole has developed just after the speed bump in the road.',
    'The blacktop is missing in a wheel-sized patch at the stop line.',
    'A repaired hole in the lane has reopened with a raised edge.',
    'The bus pullout has a pothole near where the front door lines up.',
    'A pothole at the merge taper needs a fresh asphalt patch.',
    'There is a large depression where the road surface broke apart.',
  ],
  water: [
    'The opening that drains the gutter is packed with mud.',
    'A steady stream of clear water is emerging from a crack below street level.',
    'A blocked stormwater inlet is sending runoff around the curb cut.',
    'A drain below the hill has stopped taking water during heavy rain.',
    'The grate at the bottom of the street is blocked by branches.',
    'There is a constant trickle from a suspected leak in the underground public supply pipe.',
    'Water from the city pipe is seeping up near the curb.',
    'A street inlet filled with silt is sending rain runoff toward the storefronts.',
    'The sewer access point gives off a strong odor and is leaking dirty water.',
    'The drain opening at the curb keeps overflowing even after the rain eases.',
    'The public supply line appears to be leaking under the sidewalk.',
    'The roadway drainage slot is plugged and needs clearing.',
    'Rain cannot drain at the low point because the grate is clogged with litter.',
    'A damaged public water pipe is feeding a small stream across the lane.',
    'The sewer opening has sewage collecting around its rim.',
  ],
  unsure: [
    'Something on our block needs repair, but I have no description.',
    'There is a problem beside the entrance and I cannot say what it is.',
    'A neighbor asked me to report a problem without telling me what happened.',
    'I can hear something unusual outside but cannot identify what is making it.',
    'There might be damage nearby, but I do not know what was damaged.',
    'Someone mentioned a recurring issue in the area and did not give details.',
    'The service request I received just says someone should come and check.',
    'A public fixture looks wrong, but I cannot tell what kind of fixture it is.',
    'Something changed around the corner, but I cannot describe what changed.',
    'I need to renew a library card.',
    'How do I register a business name?',
    'I need to reschedule a driving test.',
    'Where do I pay a parking summons?',
    'I want to enroll my child in a summer arts class.',
    'How do I book a visit to a municipal archive?',
    'I need directions to a post office.',
    'Where do I get a permit for a parade?',
    'How do I replace a lost driver’s license?',
  ],
};

const abstentionSeeds = [
  'I saw a notice about an issue but cannot remember what the issue was.',
  'Staff are needed somewhere nearby, but I have no address or description.',
  'Can you send the right department? I have no other information.',
  'The person who reported this just said that things are worse again.',
  'There is a concern here involving an object I cannot identify.',
  'I am trying to report an issue and do not know what service was involved.',
  'Can I reserve a room for a book club?',
  'I have a question about filing my local income taxes.',
  'I want to change my mailing address with the post office.',
  'Can a transit attendant refund a duplicate fare charge?',
  'How can I book an appointment to get a marriage license?',
  'I need help finding the schedule for a museum lecture.',
];

const wrappers = [
  text => text,
  text => 'Could you route this for me? ' + text,
  text => 'A resident sent this report: ' + text,
  text => 'I want to open a service request. Here is the description: ' + text,
  text => 'Please forward this to the appropriate team. ' + text,
  text => 'I spoke with a neighbor, who said: “' + text + '”',
  text => 'I’m reporting the following. ' + text,
  text => 'Here is the message from the building’s front desk: ' + text,
  text => 'During my walk I received this request: ' + text,
  text => 'What service should handle the following message? ' + text,
  text => 'From a note left at the front desk: “' + text + '”',
  text => 'For the city helpline, I wrote down the following: ' + text,
];

const correctRepairs = new Map(EDITABLE.map(row => [row.id, row.expected]));
const seeds = TRAINING.map(row => ({
  id: row.id,
  text: rewritten.get(row.id) ?? row.text,
  label: correctRepairs.get(row.id) ?? row.label,
}));

const synthetic = Object.entries(routingScenarios).flatMap(([label, scenarios]) =>
  scenarios.flatMap((scenario, index) =>
    (label === 'unsure' ? wrappers.slice(0, 11) : wrappers).map((wrap, variant) => ({
      id: label + '-variation-' + (index + 1) + '-' + (variant + 1),
      text: wrap(scenario),
      label,
    }))
  )
);
const rows = [
  ...seeds,
  ...abstentionSeeds.map((text, index) => ({ id: 'unsure-seed-' + (index + 1), text, label: 'unsure' })),
  ...synthetic,
];

const hash = id => createHash('sha256').update(id).digest('hex');
const byHash = (first, second) => hash(first.id).localeCompare(hash(second.id));

// Introduce the same amount of label noise in each routing class and preserve the label counts.
const changed = new Map();
for (const [index, label] of categoryIds.entries()) {
  const fixed = label === 'streetlight' ? EDITABLE.map(row => seeds.find(seed => seed.id === row.id)) : [];
  const eligible = rows.filter(row => row.label === label && !correctRepairs.has(row.id)).sort(byHash);
  const wrongLabel = categoryIds[(index + 1) % categoryIds.length];
  for (const row of [...fixed, ...eligible.slice(0, 24 - fixed.length)]) {
    changed.set(row.id, wrongLabel);
  }
}

const ordered = rows.sort(byHash);
const changes = ordered.flatMap((row, index) => changed.has(row.id) ? [{
  trainingLine: index + 1,
  id: row.id,
  messy: changed.get(row.id),
  clean: row.label,
}] : []);
const trainingRecord = (row, label) => ({ instruction: prefix + row.text, response: label });
const clean = ordered.map(row => trainingRecord(row, row.label));
const messy = ordered.map(row => trainingRecord(row, changed.get(row.id) ?? row.label));
const heldOut = EVALUATION.map(row => ({
  id: row.id,
  question: row.text,
  instruction: prefix + row.text,
  expected: row.label,
}));

for (const [name, records] of Object.entries({
  'train-messy': messy,
  'train-clean': clean,
  'held-out': heldOut,
  'label-changes': changes,
})) {
  writeFileSync(new URL(name + '.jsonl', import.meta.url),
    records.map(record => JSON.stringify(record)).join('\n') + '\n');
}

const repairIds = new Set(EDITABLE.map(row => row.id));
const examples = [
  ...changes.filter(change => repairIds.has(change.id)),
  ...changes.filter(change => !repairIds.has(change.id)),
].map(({ trainingLine, messy, clean }) => ({
  trainingLine,
  request: ordered[trainingLine - 1].text,
  messy,
  clean,
}));

writeFileSync(new URL('../../docs/autoscientist-data.json', import.meta.url),
  JSON.stringify({ rowsPerDataset: clean.length, examples }, null, 2) + '\n');
