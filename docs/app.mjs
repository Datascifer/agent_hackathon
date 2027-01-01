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
let activeEvaluation;
let trainingExamples = [];
const runSteps = [...document.querySelectorAll('.run-step')];
const runButtons = [...document.querySelectorAll('[data-run-step]')];
const replayDurations = [4500, 5000];
let activeRunStep = 0;
let replayTimer;
let replayPaused = false;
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
  if (id !== 'autoscientist') stopReplay();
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
    element('p', result.avoidedGuesses + ' / ' + result.ambiguousCount + ' times it correctly said “I’m not sure”', 'metric-sub'),
  );
  return card;
}

function predictionCard(before, after, beforeTitle, afterTitle, shared = false) {
  const card = element('article', undefined, 'case panel');
  const details = element('dl', undefined, shared ? 'shared-answer' : '');
  const values = shared ? [['Both models answered', before.prediction]] :
    [[beforeTitle, before.prediction], [afterTitle, after.prediction]];
  values.push(['Expected', before.label]);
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
  card.append(element('p', before.text), details);
  if (!shared) card.append(element('p', status, 'case-status'));
  return card;
}

function renderComparison(result, edits) {
  const delta = result.correctRoutes - baseline.correctRoutes;
  const outcome = delta === 0 ? 'The helper got the same number of requests right.' :
    Math.abs(delta) + (delta > 0 ? ' more' : ' fewer') + ' test requests went to the right service.';
  $('comparison-summary').textContent = 'We asked the same questions again after you changed ' +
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
  for (const [title, value] of [['With mistakes', before], ['After the fixes', after]]) {
    const group = element('div');
    group.append(element('dt', title), element('dd', value));
    labels.append(group);
  }
  return labels;
}

function renderTrainingExample() {
  const example = trainingExamples[$('run-example').selectedIndex];
  if (!example) return;
  const card = element('article', undefined, 'panel case repair-example');
  const labels = labelPair(LABELS[example.messy], LABELS[example.clean]);
  labels.classList.add('repair-labels');
  card.append(
    element('p', example.request),
    labels,
    element('p', 'Line ' + example.trainingLine + ' in both datasets', 'case-status'),
  );
  $('run-example-card').replaceChildren(card);
}

function renderTrainingData(data) {
  trainingExamples = data.examples;
  $('run-data-summary').textContent = 'We fixed the service labels on ' + trainingExamples.length + ' of ' +
    data.rowsPerDataset.toLocaleString('en-US') + ' sample requests. The requests themselves stayed the same.';
  $('run-example').replaceChildren(...trainingExamples.map((example, index) => {
    const short = example.request.length > 62 ? example.request.slice(0, 59) + '…' : example.request;
    return element('option', (index + 1) + '. ' + short);
  }));
  $('run-example').disabled = false;
  $('play-run').disabled = false;
  renderTrainingExample();
}

function parseRun(run) {
  if (run?.status === 'pending') return run;
  if (run?.status !== 'recorded' || typeof run.baseModel !== 'string' || !run.baseModel.trim() ||
      typeof run.summary !== 'string' || !run.summary.trim() || !Array.isArray(run.changes) ||
      !run.changes.length || run.changes.some(change => typeof change !== 'string' || !change.trim())) {
    throw new Error('Incomplete run report');
  }
  const original = scoreRunEvaluation(EVALUATION, run.predictions);
  let harder;
  if (run.harder) {
    const { questions, predictions, summary } = run.harder;
    if (!Array.isArray(questions) || !questions.length ||
        questions.some(row => typeof row?.id !== 'string' || typeof row.text !== 'string' ||
          !row.id || !row.text.trim() || !Object.hasOwn(LABELS, row.label)) ||
        new Set(questions.map(row => row.id)).size !== questions.length ||
        typeof summary !== 'string' || !summary.trim()) {
      throw new Error('Incomplete harder evaluation report');
    }
    harder = { ...scoreRunEvaluation(questions, predictions), summary };
  }
  return { ...run, original, harder };
}

function scoreRunEvaluation(questions, predictions) {
  const validLabel = label => label === null || Object.hasOwn(LABELS, label);
  if (!predictions || Object.keys(predictions).length !== questions.length) {
    throw new Error('Missing evaluation predictions');
  }
  for (const { id } of questions) {
    const pair = Object.hasOwn(predictions, id) && predictions[id];
    if (!pair || !validLabel(pair.before) || !validLabel(pair.after)) {
      throw new Error('Missing evaluation prediction for ' + id);
    }
  }
  // Saved predictions share the same scoring rules as the browser run.
  const score = side => summarize(questions.map(question => ({
    ...question,
    prediction: predictions[question.id][side],
  })));
  return { questions, predictions, before: score('before'), after: score('after') };
}

function renderRunRecipe(run) {
  const setting = value => typeof value === 'number' || typeof value === 'string' && value.trim() ?
    String(value) : 'Unavailable';
  const settings = Object.entries(recipeFields).flatMap(([field, title]) => {
    const before = setting(run.proposedRecipes?.before?.[field]);
    const after = setting(run.proposedRecipes?.after?.[field]);
    return before === 'Unavailable' && after === 'Unavailable' ? [] : [{ title, before, after }];
  });
  if (!settings.length) {
    notice('run-recipe-results', 'Training plan pending',
      'Both versions are set to start with the same AI and learn from the prepared examples. AutoScientist’s proposed settings will appear here when available.');
    return;
  }
  const card = element('div', undefined, 'panel');
  const shared = settings.every(row => row.before === row.after);
  const exact = element('details', undefined, 'recipe-details');
  exact.append(element('summary', 'See the exact settings'));
  if (shared) {
    const details = element('dl', undefined, 'shared-recipe');
    for (const { title, before } of settings) {
      const setting = element('div');
      setting.append(element('dt', title), element('dd', before));
      details.append(setting);
    }
    card.append(element('h3', 'Same training plan for both versions', 'run-status-title'),
      element('p', 'AutoScientist picked the same starting AI and the same way for it to learn in both runs.', 'score-note'));
    exact.append(details);
  } else {
    card.append(element('h3', 'AutoScientist proposed two training plans', 'run-status-title'));
    for (const { title, before, after } of settings) {
      const row = element('div', undefined, 'run-setting');
      row.append(element('h3', title), labelPair(before, after));
      exact.append(row);
    }
  }
  card.append(exact);
  $('run-recipe-results').replaceChildren(card);
}

function runScorecard(title, result) {
  const card = element('section', undefined, 'panel run-scorecard');
  card.append(element('h3', title));
  for (const [label, correct, total] of [
    ['Sent to the right team', result.correctRoutes, result.routeCount],
    ['Said “I’m not sure” when needed', result.avoidedGuesses, result.ambiguousCount],
  ]) {
    const value = element('p', undefined, 'scorecard-line');
    value.append(element('span', label), element('strong', correct + '/' + total));
    const track = element('div', undefined, 'score-track');
    track.setAttribute('aria-hidden', 'true');
    const fill = element('span');
    fill.style.setProperty('--score', total ? correct / total : 0);
    track.append(fill);
    card.append(value, track);
  }
  return card;
}

function predictionsAgree(pair) {
  return pair.before !== null && pair.before === pair.after;
}

function questionMatrix(run, shared) {
  const matrix = element('div', undefined, 'run-matrix');
  const instructions = shared ?
    'Both models gave the same answers. Pick a numbered square to see their shared answer.' :
    'Pick a numbered square to compare the answers. The top mark is for the model trained with label mistakes. The bottom mark is for the model trained with corrected labels.';
  matrix.append(element('h3', 'Try any of the ' + run.questions.length + ' questions', 'run-status-title'),
    element('p', instructions, 'score-note'));
  const legend = element('div', undefined, 'matrix-legend');
  for (const [label, correct] of [['Correct', true], ['Incorrect', false]]) {
    const item = element('span');
    const mark = element('span', undefined, correct ? 'matrix-mark correct' : 'matrix-mark incorrect');
    mark.setAttribute('aria-hidden', 'true');
    item.append(mark, element('span', label));
    legend.append(item);
  }
  matrix.append(legend);
  for (const [title, rows] of [
    ['Requests with a clear team', run.questions.filter(row => row.label !== 'unsure')],
    ['Requests it shouldn’t guess at', run.questions.filter(row => row.label === 'unsure')],
  ]) {
    const cells = element('div', undefined, 'matrix-cells');
    rows.forEach((row, index) => {
      const predictions = run.predictions[row.id];
      const correct = predictions.before === row.label;
      const repairedCorrect = predictions.after === row.label;
      const cell = element('button', undefined, 'matrix-cell');
      cell.type = 'button';
      cell.dataset.question = row.id;
      cell.setAttribute('aria-pressed', 'false');
      const outcome = shared ?
        ' Both models ' + (correct ? 'correct.' : 'incorrect.') :
        ' Model trained with label mistakes: ' + (correct ? 'correct' : 'incorrect') +
        '. Model trained with corrected labels: ' + (repairedCorrect ? 'correct.' : 'incorrect.');
      cell.setAttribute('aria-label', row.text + outcome);
      cell.title = row.text;
      cell.append(element('span', String(index + 1)));
      for (const matched of shared ? [correct] : [correct, repairedCorrect]) {
        const mark = element('span', undefined, matched ? 'matrix-mark correct' : 'matrix-mark incorrect');
        mark.setAttribute('aria-hidden', 'true');
        cell.append(mark);
      }
      cells.append(cell);
    });
    matrix.append(element('h4', title, 'matrix-heading'), cells);
  }
  return matrix;
}

function renderRunQuestion() {
  const questions = activeEvaluation?.questions ?? EVALUATION;
  const question = questions.find(row => row.id === $('run-question').value) ?? questions[0];
  for (const cell of $('run-question-map').querySelectorAll('[data-question]')) {
    cell.setAttribute('aria-pressed', String(cell.dataset.question === question.id));
  }
  if (!activeEvaluation) {
    const card = element('article', undefined, 'panel case');
    card.append(element('p', question.text), element('p', 'Expected answer: ' + LABELS[question.label], 'case-status'));
    $('run-question-card').replaceChildren(card);
    return;
  }
  const pair = activeEvaluation.predictions[question.id];
  const card = predictionCard(
    activeEvaluation.before.predictions.find(row => row.id === question.id),
    activeEvaluation.after.predictions.find(row => row.id === question.id),
    'Trained with label mistakes',
    'Trained with corrected labels',
    predictionsAgree(pair),
  );
  if (!predictionsAgree(pair)) {
    const onlyCorrected = pair.after === question.label && pair.before !== question.label;
    const onlyOriginal = pair.before === question.label && pair.after !== question.label;
    card.querySelector('.case-status').textContent = onlyCorrected ?
      'Only the model with corrected examples got this right.' : onlyOriginal ?
      'Only the model with mistakes in its examples got this right.' :
      pair.before === pair.after ? 'Both models returned an invalid answer.' : 'The models gave different answers.';
  }
  if (typeof question.explanation === 'string' && question.explanation.trim()) {
    card.append(element('p', question.explanation, 'case-explanation'));
  }
  if (typeof pair.beforeRaw === 'string' || typeof pair.afterRaw === 'string') {
    const raw = element('details', undefined, 'raw-response');
    raw.append(element('summary', 'See what each model returned'));
    for (const [title, response] of [['Trained with label mistakes', pair.beforeRaw], ['Trained with corrected labels', pair.afterRaw]]) {
      if (typeof response === 'string') raw.append(element('p', title + ': ' + response));
    }
    card.append(raw);
  }
  $('run-question-card').replaceChildren(card);
}

function renderRun(run) {
  savedRun = run;
  renderRunRecipe(run);
  $('run-evaluation-picker').hidden = !run.harder;
  $('run-context-details').hidden = run.status !== 'recorded';
  if (run.status === 'pending') {
    activeEvaluation = undefined;
    $('run-question-map').replaceChildren();
    resetRunQuestions(EVALUATION, openingCase.id);
    notice('run-results', 'Run pending', 'Browse the 36 evaluation questions now. Both models’ answers and scores will appear here once the checkpoints have been evaluated.');
    renderRunQuestion();
    return;
  }
  if (run.harder) $('show-harder-questions').textContent = 'Harder questions (' + run.harder.questions.length + ')';
  showRunEvaluation(run.harder ? 'harder' : 'original');
}

function resetRunQuestions(questions, initialId) {
  $('run-question').replaceChildren(...questions.map(row => {
    const option = element('option', row.text);
    option.value = row.id;
    return option;
  }));
  $('run-question').value = initialId;
}

function showRunEvaluation(name) {
  const run = savedRun[name];
  activeEvaluation = run;
  const isHarder = name === 'harder';
  $('show-harder-questions').setAttribute('aria-pressed', isHarder);
  $('show-original-questions').setAttribute('aria-pressed', !isHarder);
  const differences = run.questions.filter(row => {
    const pair = run.predictions[row.id];
    return pair.before !== pair.after;
  });
  const allMatched = run.questions.every(row => predictionsAgree(run.predictions[row.id]));
  const allCorrect = allMatched && run.before.correctRoutes === run.before.routeCount &&
    run.before.avoidedGuesses === run.before.ambiguousCount;
  const heading = $('run-answers').querySelector('h2');
  heading.textContent = allCorrect ? 'Both versions got every question right' :
    allMatched ? 'Both versions gave the same answers' : 'Here’s how the answers compared';
  heading.classList.add('result-title');

  const metrics = element('div', undefined, 'metrics run-scorecards');
  metrics.append(runScorecard('With mistakes in the examples', run.before),
    runScorecard('With corrected examples', run.after));
  const testNote = 'We asked both versions the same ' + run.questions.length + ' questions they hadn’t trained on.';
  const note = isHarder ?
    testNote + ' These requests use less direct wording, mention other services, or leave out key details.' :
    allCorrect ? testNote + ' Fixing the labels didn’t raise the score on this test.' : testNote;
  $('run-results').replaceChildren(element('p', note, 'score-note'), metrics);
  if (isHarder) {
    const originalOnly = differences.filter(row => run.predictions[row.id].before === row.label).length;
    const repairedOnly = differences.filter(row => run.predictions[row.id].after === row.label).length;
    const breakdown = element('p', undefined, 'challenge-breakdown');
    breakdown.append(
      element('strong', differences.length === 1 ? '1 answer differed. ' : differences.length + ' answers differed. '),
      element('span', repairedOnly + ' right only with corrected labels · ' + originalOnly + ' right only with label mistakes.'),
    );
    $('run-results').append(breakdown);
  } else if (Array.isArray(savedRun.comparisonExplanation) && savedRun.comparisonExplanation.length) {
    const explanation = element('section', undefined, 'panel run-explanation');
    const title = element('h3', 'Why did the first helper improve?', 'run-status-title');
    title.id = 'run-explanation-title';
    explanation.setAttribute('aria-labelledby', title.id);
    explanation.append(title);
    for (const part of savedRun.comparisonExplanation) {
      explanation.append(element('h4', part.title), element('p', part.text));
    }
    $('run-results').append(explanation);
  }
  $('run-question-map').replaceChildren(questionMatrix(run, allMatched));

  const changes = element('ul');
  changes.append(...savedRun.changes.map(change => element('li', change)));
  $('run-context').replaceChildren(
    element('p', 'Base model: ' + savedRun.baseModel, 'result-note'),
    element('p', isHarder ? run.summary : savedRun.summary, 'result-note'),
    element('h3', 'Changes recorded', 'run-status-title'),
    changes,
  );
  resetRunQuestions(run.questions, differences[0]?.id ?? run.questions[0].id);
  renderRunQuestion();
}

function showRunStep(id, focus = true) {
  const index = runSteps.findIndex(panel => panel.id === id);
  activeRunStep = index;
  runSteps.forEach((panel, position) => {
    panel.hidden = position !== index;
    if (panel.hidden) runButtons[position].removeAttribute('aria-current');
    else runButtons[position].setAttribute('aria-current', 'step');
  });
  const next = $('next-run-step');
  next.hidden = index === runSteps.length - 1;
  if (!next.hidden) {
    next.dataset.next = runSteps[index + 1].id;
    next.firstChild.textContent = index === 0 ? 'See the training plan ' : 'Compare their answers ';
  }
  if (focus) runSteps[index].querySelector('h2').focus();
}

function stopReplay(buttonText = 'Play replay') {
  window.clearTimeout(replayTimer);
  replayTimer = undefined;
  replayPaused = buttonText === 'Resume replay';
  $('play-run').textContent = buttonText;
  $('autoscientist').classList.remove('is-replaying');
}

function advanceReplay() {
  const duration = replayDurations[activeRunStep];
  replayTimer = window.setTimeout(() => {
    showRunStep(runSteps[activeRunStep + 1].id, false);
    if (activeRunStep === runSteps.length - 1) stopReplay('Play again');
    else advanceReplay();
  }, duration);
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

resetRunQuestions(EVALUATION, openingCase.id);
$('show-harder-questions').addEventListener('click', () => showRunEvaluation('harder'));
$('show-original-questions').addEventListener('click', () => showRunEvaluation('original'));
$('run-example').addEventListener('change', renderTrainingExample);
$('run-question').addEventListener('change', renderRunQuestion);
$('run-question-map').addEventListener('click', event => {
  const cell = event.target.closest('[data-question]');
  if (!cell) return;
  $('run-question').value = cell.dataset.question;
  renderRunQuestion();
  $('run-question').focus();
});
for (const button of runButtons) {
  button.addEventListener('click', () => {
    stopReplay();
    showRunStep(button.dataset.runStep);
  });
}
$('next-run-step').addEventListener('click', event => {
  stopReplay();
  showRunStep(event.currentTarget.dataset.next);
});
$('play-run').addEventListener('click', () => {
  if (replayTimer !== undefined) {
    stopReplay('Resume replay');
    return;
  }
  if (!replayPaused) {
    $('run-example').selectedIndex = 0;
    renderTrainingExample();
    showRunStep('run-data', false);
  }
  $('play-run').textContent = 'Pause replay';
  $('autoscientist').classList.add('is-replaying');
  advanceReplay();
});
for (const panel of runSteps) {
  panel.addEventListener('focusin', () => {
    if (replayTimer !== undefined) stopReplay('Resume replay');
  });
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden && replayTimer !== undefined) stopReplay('Resume replay');
});

document.querySelectorAll('[data-open-run]').forEach(button => {
  button.addEventListener('click', () => {
    $('back-to-results').hidden = button.id !== 'open-run';
    stopReplay();
    showRunStep('run-data', false);
    showStep('autoscientist');
    renderRunQuestion();

    runDataRequest ??= loadPublicJson('./autoscientist-data.json');
    runDataRequest.then(renderTrainingData).catch(() => {
      runDataRequest = undefined;
      $('run-data-summary').textContent = 'The examples could not be loaded. The full datasets are linked below.';
    });

    if (!savedRun) {
      notice('run-recipe-results', 'Loading the training plan', 'Looking for the settings AutoScientist proposed.');
      notice('run-results', 'Loading saved results', 'Checking for the AutoScientist run.');
    }
    runRequest ??= loadPublicJson('./autoscientist-run.json').then(parseRun);
    runRequest.then(renderRun).catch(() => {
      runRequest = undefined;
      notice('run-recipe-results', 'Training plan unavailable', 'The saved run report could not be loaded.');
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
