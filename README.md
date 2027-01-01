# Agent Hackathon

**Same model, different data** is a 311-style demo for vibeFORWARD M3. See where a sample request goes, repair the examples that taught the helper, retrain, and compare answers on the same questions.

## Run the demo

From the repository root:

```sh
python3 -m http.server 8000 --directory docs
```

Open http://localhost:8000. The demo is static and trains on the visitor's device. It needs no API key, backend, installation, or external fonts. The free-text exercise also runs locally.

## Repository layout

| Path | Purpose |
| --- | --- |
| `docs/index.html`, `docs/styles.css`, `docs/assets/` | Step-by-step demo and visual assets |
| `docs/app.mjs` | Editing, retraining, comparisons, and saved run view |
| `docs/classifier.mjs` | TF–IDF text features, weighted nearest-neighbor routing, and evaluation |
| `docs/data.mjs` | 150 synthetic training examples, three editable rows, and the 36 public test questions |
| `docs/autoscientist-data.json` | Generated walkthrough with the 120 documented label repairs |
| `docs/autoscientist-run.json` | Optional real recipe proposals and saved run predictions |

The two routing scores count correct service assignments out of 30 routable requests. A separate count shows how often the helper declined the six unclear or out-of-scope requests. Every browser score is computed from the active model and the frozen public test set. The examples are fictional, and the category names are simplified for this demo.

## Publish on GitHub Pages

Set **Settings → Pages → Source** to **GitHub Actions**. The [Pages workflow](.github/workflows/pages.yml) publishes the contents of `docs/` when that folder or the workflow changes on `main`. You can also run it manually from the **Actions** tab by selecting `main`. The deployment link appears in the workflow run.

## Add the real AutoScientist run

The [311 pilot](experiments/autoscientist-311/README.md) includes the paired training uploads, frozen public questions, and run instructions.

The walkthrough displays the data and evaluation questions immediately. Actual proposals and results can be published independently. To load a recorded run, update `docs/autoscientist-run.json` with these fields:

| Field | Format |
| --- | --- |
| `status` | `"recorded"` |
| `baseModel` | Name and version of the base model |
| `summary` | How the two runs were configured and compared. State whether the recipe changed. |
| `changes` | Array of strings describing the documented changes |
| `predictions` | Object keyed by every ID in `EVALUATION` in `docs/data.mjs`. Each value has a `before` and `after` label, or `null` for an invalid response. Optional `beforeRaw` and `afterRaw` strings preserve the answers as returned. |
| `proposedRecipes` | Optional object with `before` and `after` objects. Use public values from the actual proposals for any of these fields: `model`, `algorithm`, `epochs`, `learningRate`, `loraRank`, `iterations`. This field also works with `"status": "pending"`, before there are scored checkpoints. |
| `comparisonExplanation` | Optional list of `{ "title": "...", "text": "..." }` entries explaining how the browser and recorded results compare. Update or remove it for a different experiment. |
| `harder` | Optional separate evaluation with `questions` (each with `id`, `text`, `label`, and optional `explanation`), `predictions` in the same format keyed by those IDs, and a short `summary` of the method. |

Use the label IDs `streetlight`, `parks`, `sanitation`, `roads`, `water`, and `unsure`. Run both versions on the public evaluation questions and record the resulting labels. The page derives metrics from these predictions, using the same scoring as the browser demo. Invalid responses count as errors. Keep event challenge questions, credentials, and private training data out of the public repository.

The hero photograph is AI-generated.
