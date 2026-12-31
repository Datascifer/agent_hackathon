const STOP_WORDS = new Set((
  'a an the was were is are has have had have been and or at by to for of it its ' +
  'in on my our their this that with after before near outside over as from into ' +
  'because can who where what how need please someone keeps still city public ' +
  'something building block yesterday morning today out stopped i me we you they up down broken'
).split(' '));

function tokenize(text) {
  return (text.toLowerCase().replace(/street lights?/g, 'streetlight').match(/[a-z]+/g) || [])
    .filter(word => !STOP_WORDS.has(word))
    .map(word => word.length > 4 ? word.replace(/s$/, '') : word);
}

function vectorize(tokens, weights) {
  const vector = new Map();
  for (const token of tokens) {
    if (weights.has(token)) vector.set(token, weights.get(token));
  }
  const length = Math.hypot(...vector.values());
  for (const [token, weight] of vector) vector.set(token, weight / length);
  return vector;
}

function similarity(first, second) {
  let score = 0;
  for (const [token, weight] of first) score += weight * (second.get(token) || 0);
  return score;
}

export function train(examples) {
  const documents = examples.map(example => ({ ...example, tokens: tokenize(example.text) }));
  const counts = new Map();
  for (const { tokens } of documents) {
    for (const token of new Set(tokens)) counts.set(token, (counts.get(token) || 0) + 1);
  }
  const weights = new Map([...counts].map(([token, count]) => [
    token, 1 + Math.log((1 + documents.length) / (1 + count)),
  ]));
  const index = documents.map(({ label, tokens }) => ({ label, vector: vectorize(tokens, weights) }));

  return {
    predict(text) {
      const query = vectorize(tokenize(text), weights);
      const neighbors = index.map(({ label, vector }) => ({ label, score: similarity(query, vector) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 5);
      if ((neighbors[0]?.score || 0) < 0.24) return 'unsure';

      const votes = new Map();
      for (const { label, score } of neighbors) {
        votes.set(label, (votes.get(label) || 0) + score ** 4);
      }
      const [[leader, strength], [, runnerUp = 0] = []] = [...votes].sort((a, b) => b[1] - a[1]);
      return strength < runnerUp * 1.2 ? 'unsure' : leader;
    },
  };
}

export function evaluate(model, questions) {
  return summarize(questions.map(question => ({ ...question, prediction: model.predict(question.text) })));
}

export function summarize(predictions) {
  const routes = predictions.filter(row => row.label !== 'unsure');
  const ambiguous = predictions.filter(row => row.label === 'unsure');
  return {
    predictions,
    correctRoutes: routes.filter(row => row.label === row.prediction).length,
    routeCount: routes.length,
    avoidedGuesses: ambiguous.filter(row => row.prediction === 'unsure').length,
    ambiguousCount: ambiguous.length,
  };
}
