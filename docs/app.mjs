import { LABELS, EDITABLE, TRAINING, EVALUATION, FEATURED_IDS } from './data.mjs';
import { train, evaluate, summarize } from './classifier.mjs';

const $ = id => document.getElementById(id);
const steps = [...document.querySelectorAll('.step')];
const progress = [...document.querySelectorAll('.progress li')];
const openingCase = EVALUATION.find(row => row.id === FEATURED_IDS[0]);
const editInputs = new Map();
let baseline;
let retrainedModel;
let runRequest;
let runDataRequest;
let savedRun;
let trainingExamples = [];
const runSteps = [...document.querySelectorAll('.run-step')];
const recipeFields = {
  model: 'Base model',
  algorithm: 'Training method',
  epochs: 'Epochs',
  learningRate: 'Learning rate',
  loraRank: 'LoRA rank',
  iterations: 'Iteration budget',
};

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function showStep(id) {
  steps.forEach((step, index) => {
    step.hidden = step.id !== id;
    if (step.hidden) progress[index].removeAttribute('aria-current');
    else progress[index].setAttribute('aria-current', 'step');
  });
  $(id).querySelector('h1').focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

function collectEdits() {
  return new Map(EDITABLE.filter(row => editInputs.get(row.id).value !== row.label)
    .map(row => [row.id, editInputs.get(row.id).value]));
}

function updateEditCount() {
  const count = collectEdits().size;
  $('edit-count').textContent = count + ' of ' + EDITABLE.length + ' labels changed';
  $('repair-form').querySelector('button[type="submit"]').disabled = count === 0;
}

function metric(title, result) {
  const card = element('div', undefined, 'panel');
  card.append(
    element('h2', title),
    element('p', result.correctRoutes + ' / ' + result.routeCount, 'metric-value'),
    element('p', 'Routed correctly', 'metric-sub'),
    element('p', result.avoidedGuesses + ' / ' + result.ambiguousCount + ' unclear or out-of-scope requests declined', 'metric-sub'),
  );
  return card;
}

function predictionCard(before, after, beforeTitle, afterTitle) {
  const card = element('article', undefined, 'case panel');
  const details = element('dl');
  const values = [
    [beforeTitle, before.prediction],
    [afterTitle, after.prediction],
    ['Expected', before.label],
  ];
  for (const [title, label] of values) {
    const item = element('div');
    const accuracy = title === 'Expected' ? '' : label === before.label ? 'correct' : 'incorrect';
    item.append(element('dt', title), element('dd', LABELS[label] ?? 'Invalid response', accuracy));
    details.append(item);
  }
  let status = 'Same answer';
  if (before.prediction !== after.prediction) {
    status = after.prediction === before.label ? 'Corrected' :
      before.prediction === before.label ? 'Changed to an incorrect answer' : 'Changed answer';
  }
  card.append(element('p', before.text), details, element('p', status, 'case-status'));
  return card;
}

function renderComparison(result, edits) {
  const delta = result.correctRoutes - baseline.correctRoutes;
  const outcome = delta === 0 ? 'The routing score stayed the same.' :
    Math.abs(delta) + (delta > 0 ? ' more' : ' fewer') + ' test requests went to the right service.';
  $('comparison-summary').textContent = 'Same training method and test questions. You changed ' +
    edits.size + (edits.size === 1 ? ' label. ' : ' labels. ') + outcome;
  $('scores').replaceChildren(metric('Before your edits', baseline), metric('After your edits', result));
  $('comparison-cases').replaceChildren(...FEATURED_IDS.map(id => predictionCard(
    baseline.predictions.find(row => row.id === id),
    result.predictions.find(row => row.id === id),
    'Before',
    'After',
  )));
  $('try-result').textContent = '';
}

function notice(target, title, message) {
  const card = element('div', undefined, 'panel');
  card.append(element('h3', title, 'run-status-title'), element('p', message, 'score-note'));
  $(target).replaceChildren(card);
}

function labelPair(before, after) {
  const labels = element('dl', undefined, 'run-detail');
  for (const [title, value] of [['Messy data', before], ['Clean data', after]]) {
    const group = element('div');
    group.append(element('dt', title), element('dd', value));
    labels.append(group);
  }
  return labels;
}

function renderTrainingExample() {
  const example = trainingExamples[$('run-example').selectedIndex];
  if (!example) return;
  const card = element('article', undefined, 'panel case');
  card.append(
    element('p', example.request),
    labelPair(LABELS[example.messy], LABELS[example.clean]),
    element('p', 'Line ' + example.trainingLine + ' in both datasets', 'case-status'),
  );
  $('run-example-card').replaceChildren(card);
}

function renderTrainingData(data) {
  trainingExamples = data.examples;
  $('run-data-summary').textContent = data.rowsPerDataset.toLocaleString('en-US') +
    ' synthetic examples in each dataset. ' + trainingExamples.length +
    ' labels were deliberately changed in the messy version. The requests and row order match.';
  $('run-example').replaceChildren(...trainingExamples.map((example, index) => {
    const short = example.request.length > 62 ? example.request.slice(0, 59) + '…' : example.request;
    return element('option', (index + 1) + '. ' + short);
  }));
  $('run-example').disabled = false;
  renderTrainingExample();
}

function parseRun(run) {
  if (run?.status === 'pending') return run;
  if (run?.status !== 'recorded' || typeof run.baseModel !== 'string' || !run.baseModel.trim() ||
      typeof run.summary !== 'string' || !run.summary.trim() || !Array.isArray(run.changes) ||
      !run.changes.length || run.changes.some(change => typeof change !== 'string' || !change.trim()) ||
      !run.predictions || Object.keys(run.predictions).length !== EVALUATION.length) {
    throw new Error('Incomplete run report');
  }
  const isPrediction = value => value === null || Object.hasOwn(LABELS, value);
  for (const { id } of EVALUATION) {
    const pair = Object.hasOwn(run.predictions, id) && run.predictions[id];
    if (!pair || !isPrediction(pair.before) || !isPrediction(pair.after)) {
      throw new Error('Missing evaluation prediction for ' + id);
    }
  }
  // Saved predictions share the same scoring rules as the browser run.
  const readPredictions = side => summarize(EVALUATION.map(question => ({
    ...question,
    prediction: run.predictions[question.id][side],
  })));
  return { ...run, before: readPredictions('before'), after: readPredictions('after') };
}

function renderRunRecipe(run) {
  const setting = value => typeof value === 'number' || typeof value === 'string' && value.trim() ?
    String(value) : 'Unavailable';
  const rows = Object.entries(recipeFields).flatMap(([field, title]) => {
    const before = setting(run.proposedRecipes?.before?.[field]);
    const after = setting(run.proposedRecipes?.after?.[field]);
    if (before === 'Unavailable' && after === 'Unavailable') return [];
    const row = element('div', undefined, 'run-setting');
    row.append(element('h3', title), labelPair(before, after));
    return [row];
  });
  if (!rows.length) {
    notice('run-recipe-results', 'Proposal pending',
      'The planned pilot uses a shared base model, LoRA fine-tuning, one iteration per run, and no extra training rows. The actual proposal will appear here when it is available.');
    return;
  }
  const card = element('div', undefined, 'panel');
  card.append(element('h3', 'Proposed by AutoScientist', 'run-status-title'), ...rows);
  $('run-recipe-results').replaceChildren(card);
}

function renderRunQuestion() {
  const question = EVALUATION.find(row => row.id === $('run-question').value);
  if (savedRun?.status !== 'recorded') {
    const card = element('article', undefined, 'panel case');
    card.append(element('p', question.text), element('p', 'Expected answer: ' + LABELS[question.label], 'case-status'));
    $('run-question-card').replaceChildren(card);
    return;
  }
  const card = predictionCard(
    savedRun.before.predictions.find(row => row.id === question.id),
    savedRun.after.predictions.find(row => row.id === question.id),
    'Model trained on messy data',
    'Model trained on clean data',
  );
  const pair = savedRun.predictions[question.id];
  if (typeof pair.beforeRaw === 'string' || typeof pair.afterRaw === 'string') {
    const raw = element('details', undefined, 'raw-response');
    raw.append(element('summary', 'Read the raw responses'));
    for (const [title, response] of [['Messy data', pair.beforeRaw], ['Clean data', pair.afterRaw]]) {
      if (typeof response === 'string') raw.append(element('p', title + ': ' + response));
    }
    card.append(raw);
  }
  $('run-question-card').replaceChildren(card);
}

function renderRun(run) {
  savedRun = run;
  renderRunRecipe(run);
  if (run.status === 'pending') {
    notice('run-results', 'Run pending', 'Browse the 36 evaluation questions now. Both models’ answers and scores will appear here once the checkpoints have been evaluated.');
  } else {
    const metrics = element('div', undefined, 'metrics');
    metrics.append(metric('Model trained on messy data', run.before), metric('Model trained on clean data', run.after));
    const changes = element('ul');
    changes.append(...run.changes.map(change => element('li', change)));
    $('run-results').replaceChildren(
      element('p', 'Base model: ' + run.baseModel, 'result-note'),
      element('p', run.summary, 'result-note'),
      metrics,
      element('h3', 'Changes recorded', 'run-status-title'),
      changes,
    );
  }
  renderRunQuestion();
}

function showRunStep(id, focus = true) {
  const buttons = [...document.querySelectorAll('[data-run-step]')];
  const index = runSteps.findIndex(panel => panel.id === id);
  runSteps.forEach((panel, position) => {
    panel.hidden = position !== index;
    if (panel.hidden) buttons[position].removeAttribute('aria-current');
    else buttons[position].setAttribute('aria-current', 'step');
  });
  const next = $('next-run-step');
  next.hidden = index === runSteps.length - 1;
  if (!next.hidden) {
    next.dataset.next = runSteps[index + 1].id;
    next.firstChild.textContent = index === 0 ? 'Review the recipe ' : 'Compare the model answers ';
  }
  if (focus) runSteps[index].querySelector('h2').focus();
}

async function loadPublicJson(path) {
  const response = await fetch(new URL(path, import.meta.url));
  if (!response.ok) throw new Error('Walkthrough data unavailable');
  return response.json();
}

document.querySelectorAll('.sample-report').forEach(quote => {
  quote.textContent = '“' + openingCase.text + '”';
});

for (const row of EDITABLE) {
  const card = element('div', undefined, 'edit-row panel');
  const description = element('div');
  const report = element('p', row.text);
  report.id = row.id + '-text';
  description.append(report, element('small', 'Original label: ' + LABELS[row.label]));
  const field = element('div', undefined, 'select-wrap');
  const select = element('select');
  select.id = row.id;
  select.setAttribute('aria-describedby', report.id);
  const label = element('label', 'Service');
  label.htmlFor = select.id;
  for (const [key, value] of Object.entries(LABELS)) {
    if (key === 'unsure') continue;
    const option = element('option', value);
    option.value = key;
    select.append(option);
  }
  select.value = row.label;
  select.addEventListener('change', updateEditCount);
  editInputs.set(row.id, select);
  field.append(label, select);
  card.append(description, field);
  $('edit-list').append(card);
}
updateEditCount();

$('start').addEventListener('click', () => {
  baseline = evaluate(train(TRAINING), EVALUATION);
  const first = baseline.predictions.find(row => row.id === openingCase.id);
  $('baseline-answer').textContent = LABELS[first.prediction];
  $('baseline-expected').textContent = LABELS[first.label];
  $('baseline-score').textContent = baseline.correctRoutes + ' of ' + baseline.routeCount +
    ' test requests went to the right service.';
  showStep('baseline');
});

document.querySelectorAll('[data-go]').forEach(button => {
  button.addEventListener('click', () => showStep(button.dataset.go));
});

$('repair-form').addEventListener('submit', event => {
  event.preventDefault();
  const edits = collectEdits();
  if (edits.size === 0) return;
  const training = TRAINING.map(row => edits.has(row.id) ? { ...row, label: edits.get(row.id) } : row);
  retrainedModel = train(training);
  renderComparison(evaluate(retrainedModel, EVALUATION), edits);
  showStep('compare');
});

$('try-form').addEventListener('submit', event => {
  event.preventDefault();
  const question = $('question').value.trim();
  $('try-result').textContent = question ?
    'The browser helper says: ' + LABELS[retrainedModel.predict(question)] : 'Enter a request first.';
});

$('run-question').replaceChildren(...EVALUATION.map(row => {
  const option = element('option', row.text);
  option.value = row.id;
  return option;
}));
$('run-example').addEventListener('change', renderTrainingExample);
$('run-question').addEventListener('change', renderRunQuestion);
document.querySelectorAll('[data-run-step]').forEach(button => {
  button.addEventListener('click', () => showRunStep(button.dataset.runStep));
});
$('next-run-step').addEventListener('click', event => showRunStep(event.currentTarget.dataset.next));

document.querySelectorAll('[data-open-run]').forEach(button => {
  button.addEventListener('click', () => {
    $('back-to-results').hidden = button.id !== 'open-run';
    $('run-question').value = openingCase.id;
    showRunStep('run-data', false);
    showStep('autoscientist');
    renderRunQuestion();

    runDataRequest ??= loadPublicJson('./autoscientist-data.json');
    runDataRequest.then(renderTrainingData).catch(() => {
      runDataRequest = undefined;
      $('run-data-summary').textContent = 'The examples could not be loaded. The full datasets are linked below.';
    });

    if (!savedRun) {
      notice('run-recipe-results', 'Loading the recipe', 'Checking for a saved proposal.');
      notice('run-results', 'Loading saved results', 'Checking for the AutoScientist run.');
    }
    runRequest ??= loadPublicJson('./autoscientist-run.json').then(parseRun);
    runRequest.then(renderRun).catch(() => {
      runRequest = undefined;
      notice('run-recipe-results', 'Recipe unavailable', 'The saved run report could not be loaded.');
      notice('run-results', 'Results unavailable', 'The saved run report could not be loaded.');
    });
  });
});

$('restart').addEventListener('click', () => {
  for (const row of EDITABLE) editInputs.get(row.id).value = row.label;
  updateEditCount();
  $('try-form').reset();
  $('compare').querySelector('details').open = false;
  showStep('intro');
});
