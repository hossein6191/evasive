# Contracts

One file. `contracts/evasive.py`, class `Evasive`, is the contract. It is written for GenVM v0.4 (header `# v0.4.0`,
runner `py-genlayer:kzybg95x1gn21dw72m7hyg0maaap04n4nx55j9yt6fkdqxtz6bz0`), the runner Studio v0.123 ships.

## Evasive

### Purpose

A bonded question-and-answer session where a non-answer costs more than an honest refusal. A respondent opens a
session with a stake from its credit, a cap of 1 to 20 questions, a question fee, a challenge bond and three windows
(asking, answering, challenging). The stake is cut into one reserve per slot, `reserve = stake // cap`, so it covers
every question the session can take. Askers pay the fee with `ask` and post one line of at most 280 characters,
stored on chain. The respondent posts one reply per question with `answer`, or openly declines with `decline`. The
asker of an answered question, and nobody else, may `challenge` the reply once. A question left without a reply is
settled by anyone after the answer deadline; an answer nobody challenged is settled by anyone after the challenge
window. `close` returns the stake no question used.

### Consensus

There is one round, `_judge(question, reply, reason)`, and only `challenge()` runs it. It is one
`gl.vm.run_nondet(leader_fn, validator_fn)` block. Its leader closure holds the file's only two
`gl.nondet.exec_prompt(..., response_format="json")` calls. Nothing is nested, and there is no web access.

The leader:

1. builds `_task(question, reply, reason, QUESTION_FIRST)` and `_task(question, reply, reason, REPLY_FIRST)`: the
   same three blocks, with the QUESTION block before the REPLY block, and after it;
2. reads each answer strictly with `_read_token`: a JSON object, or the text of one, of at most 2,000 characters,
   whose `answer` is `ANSWERED`, `DECLINED` or `EVASIVE`, case and spacing aside, read as `A`, `D` or `E`; anything
   else is `""`;
3. combines the two with `_mark`: the shared value when both are the same and not empty, `U` otherwise.

The leader returns `{"mark": <A, D, E or U>, "fp": _inputs_fp(question, reply, reason)}`. A model failure raises
`[LLM_ERROR]`, and then nothing is stored. `validator_fn` is `_agrees`: False for a leader error; otherwise it reruns
`leader_fn` inside try/except, where its own failure counts as False, and returns `theirs == mine`, the whole stored
value by exact equality.

`_clean_value(agreed, expected)` reads the agreed value back. `expected` is the fingerprint worked out outside the
round from the stored texts. A mark outside `A D E U`, or an `fp` other than `expected`, reads `U`.

| mark | outcome | money |
|---|---|---|
| `A` | answered | the challenger's bond, the fee and the reserve to the respondent |
| `D` | declined | the fee back to the asker, the bond stays with the asker, the reserve back to the respondent |
| `E` | evasive | the fee and the whole reserve to the asker, the bond stays with the asker |
| `U` | unclear | the reply stands: the fee and the reserve to the respondent, the bond stays with the asker |

### Prompt

Every instruction line is a module constant: `HEADER`, `UNTRUSTED`, `EITHER_ORDER`, then the blocks `QUESTION` and
`REPLY` (in the order of the asking) and `ARGUMENT`, then `READING`, `QUESTION`, `MEANING` and `RETURN_WORD`.
`_block(label, body)` prints only a contract label (otherwise `BLOCK`) and tags both delimiter lines with the first 16
hex characters of the body's own sha256, so a body cannot carry its own closing line. Every untrusted string is fenced
with `str(raw).replace("<", "(").replace(">", ")")` and capped at its door limit; every stored text is one line of
printable ASCII, so none can start a line of the prompt. The model is told that the argument is one party's claim
and not evidence, that the order carries no meaning, and to judge only whether the reply gives what the question asks
for, not whether it is true. It never sees an amount, an address or a clock.

### State

| Field | What it holds |
|---|---|
| `session_rows` | `"S<n>"` to `Session`: respondent, title, cap, fee, stake, reserve, bond, the three deadlines, the scorecard counters (asked, open, answered, declined, evasive, unanswered, unclear, challenged), and what has moved (fees in, to askers, to the respondent, bonds won, stake paid, returned at close) |
| `question_rows` | `"Q<n>"` to `Question`: session, number, asker, text, state (`asked`, `replied`, `settled`), kind (`answer`, `decline`), reply, challenged, reason, mark, fp, outcome, what went to each side, the bond moved |
| `seen_texts` | `"<session>|<sha256 of the normalised question>"` to a question id: the same question is never taken twice in a session |
| `per_asker` | `"<session>|<asker>"` to how many questions that address asked (at most 3) |
| `index`, `counts` | append-only lists for paged views: the questions of a session, the sessions of a respondent |
| `balances` | credit per address |
| totals | `credit_total`, `escrow_total`, `deposited_total`, `withdrawn_total`, `fees_total`, `returned`, `n_refused`, `n_challenges` |

The contract always holds `credit_total + escrow_total`; the offline suite checks this after every flow, and the
on-chain run checks it against the chain balance.

### Key methods

| Method | Who | What |
|---|---|---|
| `deposit()` payable | anyone | adds credit; never raises, a refusal sends the value back |
| `withdraw()` | anyone | pays the sender's own credit out |
| `open_session(title, cap, fee, stake, bond, ask_seconds, answer_seconds, challenge_seconds)` | anyone | the sender becomes the respondent and stakes from credit |
| `ask(session_id, text)` payable | anyone but the respondent, at most 3 each | pays the exact fee; never raises |
| `answer(question_id, text)` | the respondent | one reply, before the answer deadline |
| `decline(question_id, note)` | the respondent | an open refusal, settled at once |
| `challenge(question_id, reason)` | the asker of that question, once | stakes the bond, runs the round, settles the question |
| `settle(question_id)` | anyone | an unanswered question after the answer deadline, an unchallenged answer after the challenge window |
| `close(session_id)` | anyone | after the asking window, once every question is settled: the unused stake to the respondent |
| `session`, `scorecard`, `question`, `questions_of`, `sessions_of`, `credit`, `stats`, `rules` | views | `scorecard` is O(1): counters, not a walk |

### Reuse

Any process where one side owes another an answer and the cheap way out is to sound responsive: a public
consultation, an investor AMA, a press briefing, a support desk with a service level. The pattern generalises: price
the three exits (give it, refuse it, dodge it) separately, let the party who asked be the only one who can call the
dodge, and let the network read the question and the reply in both orders.

### Note

The validators judge whether the reply gives what the question asks for, not whether it is true. A respondent who
answers with a precise falsehood is `answered` here; catching that needs a source the contract can read, which is a
different contract.
