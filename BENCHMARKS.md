# Nomad Memory benchmarks: methods and comparisons

The [README](README.md#benchmarks) has the headline numbers. This document says what each
benchmark measures, how the numbers are computed, how to reproduce them, and how they sit
next to what other memory systems publish.

## Contents

- [What we measure, and what we don't](#what-we-measure-and-what-we-dont)
- [Datasets](#datasets)
- [Results](#results)
- [Running](#running)
- [LongMemEval](#longmemeval)
- [BEAM](#beam)
- [MemoryAgentBench](#memoryagentbench)
- [QA accuracy](#qa-accuracy)
- [How this compares](#how-this-compares)
- [Reporting norms](#reporting-norms)
- [Result files](#result-files)
- [Operational benchmarks](#operational-benchmarks)
- [Why not LoCoMo](#why-not-locomo)

## What we measure, and what we don't

Two different things get called "memory benchmark scores".

Retrieval asks whether the evidence landed in the top K results. It is computed from the
dataset's evidence labels with no model in the loop, and it is deterministic apart from the
run-to-run effects noted below. This is what nomad-memory itself does.

QA accuracy asks whether a model, reading what was retrieved, answered correctly, as judged
by a second model. It depends on the answering model, the judge and the grading prompt as
much as on memory. We have run it on all 500 LongMemEval S questions; see
[QA accuracy](#qa-accuracy).

Retrieval recall is not QA accuracy, and we don't report one as the other.

## Datasets

All open source, fetched by `bash benchmarks/download-datasets.sh [lme] [lme-m] [beam] [mab]`
into `benchmarks/data/` (git-ignored). With no arguments it fetches `lme`, `beam` and `mab`;
`lme-m` is 2.7 GB and must be named.

| Dataset | Source | Licence |
|---|---|---|
| LongMemEval S and M, cleaned (Sep 2025) | [xiaowu0162/longmemeval-cleaned](https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned) | MIT |
| BEAM 100K, 500K, 1M | [mohammadtavakoli78/BEAM](https://github.com/mohammadtavakoli78/BEAM) | code MIT, data CC BY-SA 4.0 |
| MemoryAgentBench | [ai-hyz/MemoryAgentBench](https://huggingface.co/datasets/ai-hyz/MemoryAgentBench) | MIT |

## Results

Measured on 2026-12-05 at commit `38fd5ba`. One machine, CPU embeddings, top 10, no reranker,
no API key. "All in top 10" is recall_all@10: every evidence item the question needs was
retrieved. "Any in top 10" is recall_any@10.

| Benchmark | Questions | All in top 10 | Any in top 10 | Context read |
|---|---|---|---|---|
| LongMemEval S, stored as pieces | 470 | 97.2% | 99.6% | 970 tokens |
| LongMemEval S, stored whole | 470 | 94.9% | 98.9% | 30,800 tokens |
| LongMemEval M, stored whole (sample) | 120 | 78.3% | 87.5% | 31,800 tokens |
| BEAM 100K, stored whole (3 runs) | 240 | 22.9% | 53.3% | 7,000 tokens |
| BEAM 100K, stored as pieces (3 runs) | 240 | 19.6% | 49.2% | 830 tokens |
| BEAM 500K, stored whole (10 chats) | 124 | 16.9% | 46.8% | 5,700 tokens |
| BEAM 1M, stored whole (5 chats) | 61 | 19.7% | 52.5% | 7,700 tokens |

"Stored as pieces" is `--ingest chunked`, the way the server stores a long memory; "stored
whole" is one item per session or message. On LongMemEval S, at least one evidence session is
in the top 5 for 99.2% of questions as pieces and 96.6% whole. By question type, pieces put
every session in the top 10 for 100% of knowledge-update, assistant and preference
questions, 98.4% of single-session-user, 95.9% of multi-session and 94.5% of
temporal-reasoning.

MemoryAgentBench has no evidence labels, so it is scored by whether a retrieved item contains
the gold answer:

| Split | Questions | Answer in top 5 | Answer in top 10 |
|---|---|---|---|
| Conflict_Resolution (FactConsolidation, 3 runs) | 800 | 54.8% | 59.6% |
| Accurate_Retrieval (RULER QA) | 200 | 71.5% | 83.0% |

Against the runs of 2026-11-20, before BM25 keyword search: LongMemEval S whole was 93.6%,
BEAM 100K 19.7%, BEAM 1M 16.4%, and RULER QA 82.5% in the top 10. Two went the other way by
one question each: LongMemEval M was 79.2% and BEAM 500K 17.7%.

LLM extraction at storage time (`--extract`) finds sessions the embeddings and keywords miss,
mostly facts said in passing inside a session about something else ("by the way, I just got
a smoker today"). On 40 LongMemEval S questions, the 13 whose evidence was missing from the
top 10 and 27 others, every needed session was in the top 10 for 31 with gpt-4o-mini
extracting and 32 with gemini-2.5-flash-lite, against 27 without; none of the 27 was lost.
All 470 questions with extraction haven't run yet.

Not run: LongMemEval M and BEAM 500K and 1M stored as pieces, the rest of LongMemEval M
(380 questions), and BEAM 10M.

## Running

```bash
npm run bench:longmemeval                                        # S, session level
npm run bench:longmemeval -- --granularity turn                  # S, turn level
npm run bench:longmemeval -- --variant m --per-type 20           # M, first 20 of each type
npm run bench:longmemeval -- --ingest chunked --extract          # S, with LLM extraction (needs a key)
npm run bench:beam -- --size 100K --runs 3
npm run bench:mab -- --split Conflict_Resolution --runs 3
npm run bench:mab -- --split Accurate_Retrieval
```

`--runs N` repeats the whole run and reports mean and standard deviation. `--limit N` and
`--per-type N` (LongMemEval) and `--chats N` (BEAM) take a fixed subset, the same one every
time. Every run stores each corpus in a fresh local store (LanceDB, file backend forced) and
calls the same `search()` the MCP server calls: top 10, no reranker, no API key.

Two more switches work on all three runners.

`--ingest chunked` stores each item the way `memory-ingest` does: text over 500 characters
becomes a parent plus pieces of up to 600 characters, each piece with its own vector. The
default stores each item whole and embeds its first 2,000 characters. Chunked is closer to
the product and returns far less context (about 830 tokens a query on BEAM 100K, against
7,000). It finds more on LongMemEval, whose sessions are long, and less on BEAM, whose items
are single messages.

`BENCH_EMBED_CACHE=<dir>` keeps embeddings on disk between runs. Embedding takes most of a
run's time and doesn't change when only the search code does, so with the cache on, comparing
two versions takes minutes. The cache skips the embedding step, so write latency isn't
measured; leave it off for a run whose latency you mean to publish.

`--extract` (LongMemEval) also runs the product's LLM extractor, the one `memory-extract`
uses, over every session, and stores what it returns as pieces of that session, so a match on
an extracted memory returns the whole session. The model is `NOMAD_MEMORY_LLM_MODEL`, or
gpt-4o-mini, the model memory-system papers build memories with, when that isn't set. Results
are cached under `benchmarks/data/extract-cache`, so each session is paid for once. `--ids
a,b,c` runs only those LongMemEval questions.

Run one benchmark at a time. Each loads the embedding model and a dataset, and two at once
are no faster on one CPU.

## LongMemEval

[Wu et al., ICLR 2025](https://arxiv.org/abs/2410.10813). 500 questions over a per-question
haystack of past chat sessions: about 115K tokens in S, about 1.5M tokens in M. M is far past
any model's context window, so a model can't simply read it all.

Abstention questions (the 30 `_abs` ids) are excluded from retrieval scoring, as in the
official retrieval evaluation: their labelled sessions don't hold an answer.

At session level each session is one item and the evidence is `answer_session_ids`. The first
2,000 characters of each session are embedded (bge-small reads at most 512 tokens); keyword
search sees the whole session. At turn level each turn is one item and the evidence is the
turns marked `has_answer`. Questions with no such turn are excluded and counted in the result
file.

We report recall_all@5 and @10 (every evidence item is in the top K), NDCG@10 (binary
relevance, deduplicated ranking), and recall_any@5 and @10 (at least one evidence item), which
we keep because this project published it before.

Each question gets its own store holding only its haystack, and one query runs against it, so
a LongMemEval run gives the same result every time. The question's own date is "now" for a
relative date in it ("four weeks ago").

Temporal questions label more sessions than the answer needs. "Who did I go with to the music
event last Saturday?" lists five Saturdays of music events as evidence, and recall_all wants
all five. The haystack also puts up to 27 sessions on one day, so a date alone can't pick a
session out.

## BEAM

[Tavakoli et al., ICLR 2026](https://arxiv.org/abs/2510.27246). Conversations of 128K to 10M
tokens with probing questions in ten categories: abstention, contradiction resolution, event
ordering, information extraction, instruction following, knowledge update, multi-session
reasoning, preference following, summarisation, temporal reasoning. We run 100K, 500K and 1M;
10M is not run.

Each message is one item, and its source is the message id. The evidence is the question's
`source_chat_ids`, or the `chat_id: N` entries in its `conversation_references`. Questions
that name no evidence messages (all abstention questions, and many others) can't be scored
for retrieval and are left to QA; the result file counts them.

The metrics are the same as for LongMemEval. All questions of a chat run against one store,
and search bumps recall counts as it goes, so later questions see slightly different scores.
That is why BEAM runs are repeated.

About half of the evidence BEAM retrieval misses is out of reach of search: the question
shares neither words nor meaning with it. "Could you show me how to implement a login
feature?" has as its evidence an instruction, given weeks earlier, to always format code with
syntax highlighting. Standing instructions like that are the job of procedural rules, which
nomad-memory pushes into every session; this benchmark doesn't exercise them.

## MemoryAgentBench

[Hu et al., ICLR 2026](https://arxiv.org/abs/2507.05257). We run two splits.

Conflict_Resolution (FactConsolidation, single-hop and multi-hop, 6K to 262K tokens) is a list
of numbered facts in which a later fact overrides an earlier one. Each fact is one item, with
timestamps increasing with the fact number.

Accurate_Retrieval (RULER QA and EventQA) is long documents, which we split on blank lines
into passages of up to 1,500 characters. Its LongMemEval rows are skipped, because the
LongMemEval benchmark covers them. EventQA can't be scored this way: its gold answers are
paraphrased event descriptions that appear verbatim in the book for 3 of 1,500 questions. So
the published Accurate_Retrieval numbers are RULER QA only (`--sources
ruler_qa1_197K,ruler_qa2_421K`).

The dataset labels no evidence passages, so retrieval is scored as answer_hit@5 and @10: does
a retrieved item contain a gold answer verbatim (case-insensitive). That is a weaker proxy
than recall over labelled evidence. An unrelated item can contain the answer string, and in
FactConsolidation the overridden fact contains the old answer, not the gold one, so a hit
does not show the system preferred the newer fact. Questions whose answer never appears in
the context can't be scored this way; they are dropped and counted.

## QA accuracy

```bash
ANTHROPIC_API_KEY=... npm run bench:qa -- --benchmark lme-s --mode memory --runs 3
ANTHROPIC_API_KEY=... npm run bench:qa -- --benchmark lme-s --mode full-context --runs 3
ANTHROPIC_API_KEY=... npm run bench:qa -- --benchmark beam --size 100K --mode memory --runs 3
ANTHROPIC_API_KEY=... npm run bench:qa -- --benchmark mab-cr --mode full-context --runs 3
npm run bench:qa -- --benchmark lme-s --per-type 10 --provider claude-cli   # a sample, on a Claude subscription
OPENROUTER_API_KEY=... npm run bench:qa -- --benchmark lme-s --ingest chunked --provider openrouter \
  --answer-model openai/gpt-5-mini --answer-effort high --grader-provider openrouter --grader-model openai/gpt-4o-2024-08-06   # the published run
npm run bench:qa -- --benchmark lme-s --dry-run      # build the prompts, call nothing
```

In memory mode the answering model reads the top 10 items `search()` returned, each as its
whole memory (what `memory-search` returns with `wholeMemory`), oldest first, each marked with
its date and how many days before the question that was. Full-context
mode is the no-memory baseline: the model reads the whole history, and questions whose
history exceeds 900K tokens are skipped.

`--answer-model` and `--grader-model` both default to `claude-opus-5-5`, with `--answer-effort`
(default `medium`) and `--grader-effort` (default `low`). The key comes from
`ANTHROPIC_API_KEY`. Refusals count as incorrect, and there is no server-side fallback, so
every answer and grade comes from the named models.

To run on a Claude subscription, pass `--provider claude-cli`. Both calls then go through the
Claude Code CLI signed in on this machine and need no key. Name models the CLI's way
(`--answer-model haiku --grader-model sonnet`). The CLI takes no effort setting and reports no
refusal flag, input tokens are estimated, and every call counts against the subscription's
usage limits.

To answer with any model on OpenRouter, pass `--provider openrouter --answer-model <id>`.
`--answer-effort` is sent only when given; without it a reasoning model runs at its default.
The published run uses `--answer-effort high`.
The result file records the tokens OpenRouter billed. `--ids a,b,c` runs only those
LongMemEval questions. `--extract` stores extracted memories as described under
[Running](#running), and `--facts` puts the memories extracted from each retrieved session at
the top of its block, above the transcript.

To grade with the judge LongMemEval's own script uses, pass `--grader-provider openrouter
--grader-model openai/gpt-4o-2024-08-06` with `OPENROUTER_API_KEY` set. The call uses the
official settings: temperature 0 and ten tokens for a yes or a no. `--extra-grader
provider:model` has a second judge grade the same answers and reports how often the two agree.

The grading prompts are adapted from LongMemEval's official per-type prompts, with its
off-by-one rule for temporal questions, its knowledge-update and preference rules, and its
abstention prompt. Abstention questions are included in QA. BEAM is graded as a binary pass on
the dataset's rubric, where the official BEAM scoring grades each rubric item.
MemoryAgentBench uses the default prompt. Every result file records the models, the efforts
and the full prompts.

### The full run

2026-12-05, commit `a4780c6`, all 500 LongMemEval S questions, one run. The result file, with
every answer, is
[`qa-longmemeval-s-memory-full500-gpt5mini-high-2026-12-05.json`](benchmarks/results/published/qa-longmemeval-s-memory-full500-gpt5mini-high-2026-12-05.json).

`openai/gpt-5-mini` answered through OpenRouter at high reasoning effort, after reading the top
10 sessions nomad-memory retrieved: 27,700 tokens a question as billed. Each session is headed
with its date and how many days before the question that was. Sessions were stored as pieces
(`--ingest chunked`) with no LLM at storage time. `gpt-4o-2024-08-06` judged.

| Question type | Correct | Accuracy |
|---|---|---|
| single-session-assistant | 56 of 56 | 100% |
| single-session-preference | 29 of 30 | 96.7% |
| knowledge-update | 75 of 78 | 96.2% |
| single-session-user | 66 of 70 | 94.3% |
| temporal-reasoning | 124 of 133 | 93.2% |
| multi-session | 111 of 133 | 83.5% |
| All | 461 of 500 | 92.2% |

The 30 abstention questions are counted inside their types, as the dataset labels them; 26 of
the 30 were right. The unweighted average of the six types, which is how Mastra reports, is
94.0%.

Where the 39 misses came from:

- 9 were missing an evidence session in the top 10. Retrieval had every evidence session for
  457 of the 470 questions that label any. The missing sessions are mostly about something
  else and hold the fact as an aside ("by the way, I just got a smoker today").
- 26 had every evidence session and the answer was still wrong. Most are counts and totals
  over several sessions, where the reader counted an item from a look-alike session in the
  haystack or split one event into two. Some gold answers don't follow from the sessions: one
  calls a chandelier a piece of jewelry, and one counts 15 weeks between two sessions dated
  81 days apart.
- 4 were abstention questions the reader answered.

The answering prompt asks for the facts with their dates, then the reasoning, then one line
starting "Answer:". Factual questions are judged on that line alone, which is stricter than
the official script; preference questions are judged on the whole response.

The run is not blind to the benchmark. The prompt was written against a 70-question sample
of it, and high effort and the days-before headers were chosen after trying them on 91
questions: the 45 an earlier run missed and 46 it got right.

That earlier run, the same day at commit `a55b090`, used the default reasoning effort and no
days-before headers and scored 455 of 500, 91.0%
([result file](benchmarks/results/published/qa-longmemeval-s-memory-full500-gpt5mini-default-2026-12-05.json)).
Between the two, 15 answers went from wrong to right and 9 from right to wrong, so the gain
of 6 is small beside the 24 answers that changed. Reading each session separately into
notes and answering from the notes was tried on the same 91 questions and did no better than
high effort.

The run cost $6.73: 13.9M input tokens and 1.5M output tokens for gpt-5-mini, 0.12M for the
judge. The default-effort run cost $4.75.

### The earlier sample

2026-11-24, commit `9226c51`, 70 questions (the first ten of each type and ten abstention
questions), with an earlier, shorter answering prompt
([result file](benchmarks/results/published/qa-longmemeval-s-memory-sample70-gpt4o-2026-11-24.json)).
Claude Sonnet answered from whole sessions, about 30,000 tokens a question.

| Judge | Correct | Accuracy |
|---|---|---|
| `gpt-4o-2024-08-06`, the official judge | 68 of 70 | 97.1% |
| Claude Sonnet, same answers | 65 of 70 | 92.9% |

Each time the judges split, gpt-4o passed the answer and Sonnet failed it, so a gpt-4o-graded
score runs a few points above what a stricter judge gives. With the same 70 questions and the
same prompt, gpt-4o answering scored 71.4%: the model answering moves the score more than
anything else.

### Tried since the full run

Each change was tried on a small set first, at high effort, to see whether it moves the score
before paying for all 500.

The first lesson is about the test, not the change. A set made of the questions the last run
missed flatters any change: rerunning the 461 run's settings unchanged, on its 39 misses and
39 of its correct answers, fixed 12 of the misses and broke 1. A change has to beat that
control, or fix questions every run gets wrong.

| Change | Tested on | Result |
|---|---|---|
| Extraction for retrieval (`--extract`) | 40 questions, retrieval only | 31 of 40 with every needed session in the top 10, against 27 |
| Extracted memories shown to the reader (`--facts`) | the 78 above, against the control | 13 misses fixed and 1 broken, against 12 and 1 |
| Commit to one answer instead of hedging | the 22 questions every run got wrong | 1 fixed, or 2 with `--facts` |

The commit rule came from misses that held the likely answer but hedged it ("at least 2,
could be 3", "10 or 11, most likely 11", "tell me your birthdate"), which the judge marks
wrong. It is now in the answering prompt; the published run's prompt is the one in its result
file. Most of the 22 questions no change fixed are counts across look-alike sessions, and a
few have gold answers the sessions don't support.

All three together over the 500 questions haven't run yet. A single run moves by several
questions between reruns, about as much as these changes are worth, so it should run more
than once.

What hasn't run:

- The full-context baseline, so there is no measure yet of what memory adds over handing the
  model the whole history.
- The full 500 with any other answering model, or a repeat of the same run to put a spread on 92.2%.
- QA from short pieces. The reader got whole sessions; `memory-search` returns the matched
  piece unless asked for the whole memory.
- BEAM and MemoryAgentBench QA.

## How this compares

Checked on 2026-12-05. Other systems' numbers are the ones their authors publish.

### Retrieval

Few systems publish retrieval recall on its own. MemPalace does: 96.6% recall_any@5 on
LongMemEval S in its raw mode, over all 500 questions
([its benchmarks](https://github.com/MemPalace/mempalace/blob/develop/benchmarks/BENCHMARKS.md)).
Nomad Memory scores 99.2% on the same measure with sessions stored as pieces and 96.6% with
them stored whole, over the 470 questions that have evidence.

The measure is forgiving. A [critique of MemPalace](https://arxiv.org/abs/2604.21284) reports
getting its 96.6% from a default embedding model over verbatim text with nothing else. The
stricter recall_all@10 is the number we lead with: 97.2% on S.

### Answer accuracy on LongMemEval S

| System | Accuracy | Model answering | Judge | Source |
|---|---|---|---|---|
| Mastra, observational memory | 94.9% | gpt-5-mini | gpt-4o | [Mastra](https://mastra.ai/research/observational-memory) |
| Hindsight v0.4.19 | 94.6% | a Gemini model | a Gemini model | [Hindsight](https://hindsight.ai/articles/longmemeval-explained) |
| Mem0, token-efficient algorithm | 94.4% | not named | not named | [Mem0](https://mem0.ai/blog/mem0-the-token-efficient-memory-algorithm) |
| Mastra, observational memory | 93.3% | Gemini 3 Pro | gpt-4o | [Mastra](https://mastra.ai/research/observational-memory) |
| Hindsight | 91.4% | Gemini 3 Pro | GPT-OSS 120B | [Hindsight paper](https://arxiv.org/abs/2512.12818) |
| **Nomad Memory** | **92.2%** | gpt-5-mini | gpt-4o | [the full run](#the-full-run) |
| Supermemory | 85.2% | Gemini 3 Pro | not checked | [a third-party review](https://dev.to/andrew-ooo/supermemory-review-1-ai-memory-engine-on-longmemeval-3k0e), citing Supermemory |
| Mastra, observational memory | 84.2% | gpt-4o | gpt-4o | [Mastra](https://mastra.ai/research/observational-memory) |
| Supermemory | 81.6% | gpt-4o | gpt-4o | [Hindsight paper](https://arxiv.org/abs/2512.12818), citing Supermemory |
| Zep | 71.2% | gpt-4o | gpt-4o | [Zep paper](https://blog.getzep.com/content/files/2025/01/ZEP__USING_KNOWLEDGE_GRAPHS_TO_POWER_LLM_AGENT_MEMORY_2025011700.pdf) |
| Full history, no memory | 60.2% | gpt-4o | gpt-4o | [Zep paper](https://blog.getzep.com/content/files/2025/01/ZEP__USING_KNOWLEDGE_GRAPHS_TO_POWER_LLM_AGENT_MEMORY_2025011700.pdf) |

All rows are the full 500 questions. They were still not produced the same way.

- Mastra's gpt-5-mini row is the closest to ours: the same answering model, the same judge,
  and about 30,000 tokens of context a question against our 27,700. Its 94.9% is the
  unweighted average of the six question types; its raw count is 468 of 500, 93.6%
  ([an audit](https://arxiv.org/abs/2609.38021) says the same). Ours is 461 of 500, and 94.0%
  by the six-type average. So the gap on equal terms is 7 questions.
- The systems above us use an LLM when storing. Mastra has gemini-2.5-flash rewrite each
  conversation into dated observations; Mem0 and Hindsight extract facts. Our run stored the
  raw sessions with a local embedding model and keyword search, and no LLM. nomad-memory has
  LLM extraction too; running it over the benchmark's 19,195 sessions hasn't been done.
- The model answering moves the score as much as the memory does: Mastra's own system scores
  84.2% with gpt-4o and 94.9% with gpt-5-mini.
- Hindsight's 94.6% is answered and judged by Gemini models, not the gpt-4o judge, and the
  page doesn't name the versions.
- Mem0's page names neither the answering model nor the judge. It reports about 6,800 tokens
  of context a question. Its row was last checked on 2026-11-24.
- Vendors report their own numbers, and independent reruns come out lower.
  [One paper](https://arxiv.org/abs/2610.24671) measured Mem0 at 57.0% on LongMemEval S in
  its own setup. Ours is our own number too.
- Two runs of ours with different settings differed by 6 questions, with 24 answers
  changing. A gap of a few questions between any two rows here means little.

### BEAM

Published BEAM scores are answer accuracy. Mem0 reports 64.1% at 1M tokens and 48.6% at 10M
([Mem0](https://mem0.ai/blog/ai-memory-benchmarks-in-2026)). We have only retrieval on BEAM so
far: every evidence message in the top 10 for 22.9% of questions at 100K and 19.7% at 1M, and
at least one for 53.3% and 52.5%. A retrieval rate and an answer rate can't be set side by side, and we haven't run
BEAM QA.

## Reporting norms

Every published number states the run count and the standard deviation across runs, p50 and
p95 latency for writes and reads, retrieved-context tokens per query, the embedding model
(`Xenova/bge-small-en-v1.5`, 384 dimensions, CPU), and the hardware.

Write latency is, per item, its embedding time plus its share of the batched store write. The
benchmark writes straight to storage, so this leaves out the ingest path's KG extraction,
chunking and taxonomy work (see [Ingest throughput](#ingest-throughput)). Read latency is one
`search()` call, top 10. Context tokens per query is the size of everything retrieved, at
four characters a token, which is what an answering model would read.

Runs that execute at the same time on one machine slow each other down. Result files say so,
and latency from such runs is an upper bound.

## Result files

Each run writes `benchmarks/results/<benchmark>-<timestamp>.json` (git-ignored); the ones we
publish are copied to `benchmarks/results/published/`. Each file holds `benchmark`, `version`,
`commit`, `config` (dataset, subset, embedding model, top K, run count, hardware), `results`
(per metric `{ mean, std }`, `readMs.p50` and friends, and the raw per-run summaries),
`perCategory`, `perQuestion` (first run) and `notes`.

The files dated 2026-12-05 are the current ones and hold every number quoted here and in the
README. They ran with the embedding cache on, which doesn't change recall but skips the
embedding step, so their write latency means nothing. The retrieval files dated 2026-11-20
predate BM25 keyword search and are kept for the comparison in [Results](#results).

Files dated before 2026-11 report recall_any with abstention questions included, from an
older version of the benchmark code. They are kept as history and not compared with current
ones.

## Operational benchmarks

### Synthetic suite

`npm run bench`: a 15-question smoke test, no download. Its scores move between runs of
identical code (R@5 between 73% and 80%) because search bumps recall counts in the background
while later questions run. Use it as a quick check and nothing more.

### Ingest throughput

`npm run bench:throughput` pushes N synthetic chunks (default 10,000) through `wal.ingest()` and
reports chunks per second, cold and warm. KG extraction is skipped so it needs no key.

### Query latency

`npm run bench:latency` loads N synthetic chunks and reports p50, p95 and p99 of `search()` per
query length bucket.

## Why not LoCoMo

This project used to publish LoCoMo numbers. It no longer does: about 6% of its gold answers
are wrong, its conversations fit in a model's context window (so a full-context baseline beats
memory systems), and abstention is left unscored.
