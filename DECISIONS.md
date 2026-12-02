# Decisions

What was chosen, what was refused, and which facts were measured rather than assumed. A fact marked *measured* was
observed on Studio (studio.genlayer.com, chain 61999, Studio v0.123) or with the named tool version on 2 Dec 2026.

## 1. The boundary: what the network agrees on

The network is asked one thing: for ONE challenged reply, does it give the asker the information the question asks
for (ANSWERED), openly decline to give it (DECLINED), or appear to answer while not giving it (EVASIVE)? Everything
else is code: who may ask, reply and challenge, the windows, the cap, the dedupe, the money. The model never sees an
amount, an address or a clock, so it cannot be steered by them.

The stored value is `{"mark", "fp"}`: one character and a 16-hex fingerprint of the exact inputs (question, reply,
reason). Validators rerun the leader and compare that dict by exact equality. There is no tolerance in the
comparison: a validator that read the reply differently disagrees, and the round stores nothing.

## 2. Three tokens, and why declined is not evasive

The whole point is the line between an honest refusal and a dodge, so they are two tokens, never one "not answered"
bucket. `MEANING` defines each in one sentence: DECLINED says plainly that the information will not or cannot be
given, without pretending to give it; EVASIVE reads like an answer but leaves the information out. The question is
one closed three-way question, not a pair of yes/no questions, so there is no compound reading to disagree on.

## 3. Two orders, one block

Each challenge asks the same question twice inside the same leader closure: with the QUESTION block first, and with
the REPLY block first. A reader that leans on whatever it reads last gives two different tokens and the mark `U`;
an honest reader gives the same token twice. The disagreement lands in the stored value, never in a tolerance.
Sequential prompts in one block are legal; nested nondet blocks are not.

## 4. Pricing the exits

For one question slot the respondent's position, from best to worst:

| what the respondent does | the fee | the reserve | the challenger's bond |
|---|---|---|---|
| answers (unchallenged, or challenged and upheld) | earned | back | won, if challenged |
| declines openly (`decline`, or a challenge reads DECLINED) | back to the asker | back | stays with the asker |
| says nothing by the deadline | back to the asker | half to the asker | n/a |
| evades and is challenged | back to the asker | all to the asker | stays with the asker |
| `U`: the two orders did not settle | earned | back | stays with the asker |

An honest refusal costs exactly the fee it did not earn. Silence costs half a reserve. A caught dodge costs the whole
reserve. The asker's bond is lost only when the reply really answered, so challenging a real answer is the only
expensive mistake an asker can make. `U` gives the benefit of the doubt to the posted reply and charges the asker
nothing for raising it.

`decline` exists so an honest refusal never needs the model: it settles at once, deterministically. A challenge that
reads DECLINED covers the respondent who posted a refusal through `answer`.

## 5. Once per reply, only by its asker

A reply has at most one challenge, and only the address that asked (and paid for) that question may make it. A second
challenge, from anyone, is refused before the round. So a challenge is never a second roll, and a stranger cannot
challenge a reply the asker was satisfied with. The one exception is the network's own: a round that no majority
carries stores nothing, and the same challenge may be sent again. That is not a re-roll of a stored verdict; nothing
was stored.

## 6. The stake always covers the cap

`reserve = stake // cap` is fixed at opening, and each question can cost at most one reserve. However many questions
arrive (at most `cap`), the stake pays every outcome, so no outcome can find the stake empty. The remainder of the
division and the reserves of slots never asked go back to the respondent at `close`, computed as
`stake - asked * reserve`, without a loop.

## 7. The money

- Askers pay the fee with `ask()` itself (payable). A payable call never runs the model and never raises: a refusal
  returns `ok: false` and sends the value straight back with `emit_transfer`. Value sent with a raising payable call
  is not returned on GenLayer, so no payable call has a `_fail` in its code (a static test checks).
- Stakes and bonds are credit: deposit once, stake from credit, withdraw what is left. A challenge never takes value.
- Every call settles at most one question, in `_settle`, the one place a question's money leaves escrow; its counters
  partition the settled questions into the scorecard's five lines. No call walks the questions or the askers, so no
  number of them can make a settlement too expensive (a static test checks there is no loop in any settlement path).
- The books close to the atto: the on-chain run checks the contract ends holding exactly zero.

## 8. Who may do what

| Write | Who | Why |
|---|---|---|
| `deposit`, `withdraw` | anyone, for itself | only the sender's own credit moves |
| `open_session` | anyone | the sender becomes the respondent and stakes its own credit |
| `ask` | anyone but the respondent, at most 3 per address | the respondent cannot fill its own session |
| `answer`, `decline` | the respondent | |
| `challenge` | the asker of that question | only the party owed the answer can call it a dodge |
| `settle` | anyone | fixed rule, once, after a deadline; open so neither side can hold the other's money by staying away |
| `close` | anyone | credits only the respondent, once, after every question is settled |

A static test lists the open writes with these reasons and fails on any new write that is neither gated by its
sender nor listed. Every actor has a way out of every state: an asker whose question is ignored is paid at the answer
deadline; a respondent whose answer is not challenged is paid at the end of the window; the unused stake comes back at
`close`.

## 9. The limits

- The validators judge whether the reply gives what was asked, not whether it is true. A precise falsehood reads
  ANSWERED. Checking truth needs a source the contract can read.
- Anyone may ask, so many addresses can fill the cap. Each pays the fee, the fee is the respondent's to earn by
  answering, and the cap is the respondent's own choice; a respondent that wants a closed audience should open a
  session per audience. At most 3 questions per address, and the same question (case and spacing aside) once per
  session, so one account cannot take the session alone or ask the same thing twice for a second reading.
- A respondent who colludes with an asker (or asks from a second address) can get an evasive reply waved through
  unchallenged; nothing is lost but its own reserve, which only the asker could have claimed.

## 10. Measured facts about the v0.4 tooling

- *measured* `gen_getContractSchemaForCode` on Studio loads `contracts/evasive.py` with the v0.4 header and returns
  its schema (17 methods; `ask` and `deposit` payable).
- *measured* `genvm-linter` 0.11.1rc2: `genvm-lint check contracts/evasive.py` prints "Lint failed" with two E014
  warnings ("Class 'Question' used in storage needs @allow_storage decorator", and the same for `Session`) and exits
  1; validation passes (17 methods, 8 view, 9 write). This is the false positive the `genvm-lint` skill documents:
  `@allow_storage` does not exist on the v0.4 runner. E014 is the only finding. The first run of `check` downloads
  a 310 MB SDK bundle.
- *measured* Fees, as on the earlier v0.4 builds: the generic `estimateTransactionFees()` with leader and validator
  time-unit allocations of 600 works for every deploy and write, including payable calls with value; what a
  transaction cost its sender is `data.fee_accounting.paid_fee_value - total_refunded` once `fee_accounting.status`
  is `settled`. A plain deposit cost 78,630,000,002,823 atto.

## 11. Verified, and not verified

Verified: 97 offline tests; 99 of 99 mutants killed (`tests/MUTATIONS.md`); the on-chain run in the README, whose
deployed code was read back and compared byte for byte with `contracts/evasive.py`.

Not verified: challenges read by other models than Studio's validators; sessions with many askers on chain (the run
had three; the cost of every call is independent of the number of questions by construction, and the tests check that
no loop walks a stored collection).
