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
    item.append(element('dt', title), element('dd', LABELS[label], accuracy));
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

function runNotice(title, message) {
  const card = element('div', undefined, 'panel');
  card.append(element('h2', title), element('p', message, 'result-note'));
  $('run-results').replaceChildren(card);
}

function parseRun(run) {
  if (run?.status === 'pending') return null;
  if (run?.status !== 'recorded' || typeof run.baseModel !== 'string' || !run.baseModel.trim() ||
      typeof run.summary !== 'string' || !run.summary.trim() || !Array.isArray(run.changes) ||
      !run.changes.length || run.changes.some(change => typeof change !== 'string' || !change.trim()) ||
      !run.predictions || Object.keys(run.predictions).length !== EVALUATION.length) {
    throw new Error('Incomplete run report');
  }
  for (const { id } of EVALUATION) {
    const pair = Object.hasOwn(run.predictions, id) && run.predictions[id];
    if (!pair || !Object.hasOwn(LABELS, pair.before) || !Object.hasOwn(LABELS, pair.after)) {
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

function renderRun(run) {
  if (!run) {
    runNotice('Run pending', 'The results will appear here once the AutoScientist experiment has been run and scored.');
    return;
  }
  const metrics = element('div', undefined, 'metrics');
  metrics.append(metric('Starting run', run.before), metric('Adapted run', run.after));
  const changes = element('ul');
  changes.append(...run.changes.map(change => element('li', change)));
  const cases = element('div', undefined, 'cases');
  cases.append(...FEATURED_IDS.map(id => predictionCard(
    run.before.predictions.find(row => row.id === id),
    run.after.predictions.find(row => row.id === id),
    'Starting run',
    'Adapted run',
  )));
  $('run-results').replaceChildren(
    element('p', 'Base model: ' + run.baseModel, 'result-note'),
    element('p', run.summary, 'result-note'),
    metrics,
    element('h2', 'Changes recorded', 'section-title'),
    changes,
    element('h2', 'Saved test answers', 'section-title'),
    cases,
  );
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

$('open-run').addEventListener('click', async () => {
  showStep('autoscientist');
  runNotice('Loading saved results', 'Checking for the AutoScientist run.');
  try {
    runRequest ??= fetch(new URL('./autoscientist-run.json', import.meta.url)).then(response => {
      if (!response.ok) throw new Error('Run report unavailable');
      return response.json();
    }).then(parseRun);
    renderRun(await runRequest);
  } catch {
    runRequest = undefined;
    runNotice('Results unavailable', 'The run report could not be loaded. You can still return to your browser results.');
  }
});

$('restart').addEventListener('click', () => {
  for (const row of EDITABLE) editInputs.get(row.id).value = row.label;
  updateEditCount();
  $('try-form').reset();
  $('compare').querySelector('details').open = false;
  showStep('intro');
});
