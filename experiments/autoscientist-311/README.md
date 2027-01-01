# AutoScientist 311 pilot

Run two supervised fine-tunes on the same base model and 311 routing task. Start one from deliberately mislabeled data and the other from the corrected version. Score both checkpoints against the demo’s frozen 36 questions.

## Files

| File | Use |
| --- | --- |
| [train-messy.jsonl](train-messy.jsonl) | Upload for the starting run. It contains 120 deliberately wrong service labels. |
| [train-clean.jsonl](train-clean.jsonl) | Upload for the repaired run. The requests, row order, and label totals match the starting file. |
| [held-out.jsonl](held-out.jsonl) | Run inference on each `instruction` after training. Keep `expected` on the scoring side and match predictions by `id`. |
| [label-changes.jsonl](label-changes.jsonl) | Lists each changed label, its example ID, and its one-based upload line number. |

Each upload contains 1,260 synthetic prompt/completion rows, 210 per label. There are 162 seed requests and 1,098 template variants. The pilot tests a narrow routing task and the scored questions are public demo examples. Report the sample size alongside the scores. The six abstention test questions cover unclear and out-of-scope requests. Their expected label is `unsure`.

The test IDs match the live demo. Keep the test file out of both training uploads, augmentation inputs, and AutoScientist's model selection. Several browser training requests were rewritten for this experiment because they were close to the public test wording. Regenerate the datasets, change log, and public walkthrough data with `node experiments/autoscientist-311/prepare.mjs` from the repository root.

## Run the experiment

1. Confirm the Adaption key is available to the runner as `ADAPTION_API_KEY`. Check access with the read-only `client.autoscientist.list_models()` call, then choose one eligible base checkpoint for both runs. Adaption documents a 1,000-row effective minimum for standard instruction training, with a higher minimum on some models. Choose a model with a 1,000-row minimum for this dataset. [Supported models](https://docs.adaptionlabs.ai/autoscientist/supported-models/)
2. Upload only the two training files. Use `processing_mode="raw"` with `column_mapping={"prompt":"instruction","completion":"response"}`. Wait for both dataset uploads to succeed. [Raw dataset upload](https://docs.adaptionlabs.ai/autoscientist/run-on-non-adapted-data/)
3. Start one instruction run for each dataset. Use the same explicit base model, a one-iteration budget for the pilot, and identical recipe settings wherever the platform exposes them. Omit automatic augmentation for this comparison. Record both dataset IDs, run IDs, actual recipe settings, and any differences. If AutoScientist selects different recipes, describe it as a comparison of the two AutoScientist runs rather than attributing the difference to the repaired labels alone. [Run configuration](https://docs.adaptionlabs.ai/autoscientist/running-autoscientist/)
4. Download each successful run’s best checkpoint, or use matching hosted inference endpoints if Adaption confirms they’re available for these checkpoints. Evaluate both checkpoints with the same prompt and decoding configuration. Use an output constraint to the six label IDs if the serving engine supports it. Retain raw answers and record nonconforming outputs as errors. [Download and serve a checkpoint](https://docs.adaptionlabs.ai/autoscientist/download-the-model/)

## Harder follow-up test

[harder-questions.jsonl](harder-questions.jsonl) contains 24 fictional requests written and committed before running the follow-up evaluation. There are four requests for each of the five services and four requests whose expected answer is `unsure`. The requests use indirect descriptions, mention other services, or omit key information. Use the same two existing checkpoints, routing instructions, greedy decoding, and exact label scoring. Report every case and show this targeted follow-up separately from the original 36 questions.

## Publish real predictions

Use the existing [run report format](../../README.md#add-the-real-autoscientist-run). Put the model and recipe comparison in `summary`, the actual data and recipe changes in `changes`, and pair the messy and repaired predictions by held-out ID. The site calculates routing accuracy out of 30 and correct abstentions out of six. Record invalid outputs as `null` and retain their text in `beforeRaw` or `afterRaw`. Treating them as `unsure` would inflate the abstention score. When proposals are available, use `proposedRecipes` to show them in the walkthrough even before the runs finish.

Ask the Adaption contact to confirm training access and credits for two runs, expected turnaround, whether both runs can use the same resolved recipe and seed, and whether hosted inference is available for the adapted checkpoints or we should budget a serving environment for both downloads. The public docs already describe the upload format, training minimums, SDK training calls, and checkpoint export.
