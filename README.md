# Evasive

A bonded question-and-answer session where a non-answer costs more than an honest refusal. A respondent stakes money
on its replies; the person who asked a question may challenge the reply once, and every validator reads the question
and the reply in two orders and says whether the reply answered, openly declined, or only appeared to answer.
Evasion costs the respondent a slice of its stake; an honest refusal costs it only the fee it did not earn.

A GenLayer Intelligent Contract for GenVM v0.4 (Studio v0.123). One file: `contracts/evasive.py`.

## The problem

Public consultations, investor AMAs, press briefings and support desks share one failure: the reply that sounds like
an answer and is not. "We are working hard to bring the best experience as soon as it is ready" is not a date. An
honest "we do not share that number" is at least an answer about the answer. Today both cost the respondent the same,
nothing, and the dodge looks better. Counting questions answered does not help, because a dodge counts as answered.
Deciding which replies were dodges is a judgement, and whoever makes it alone can be leaned on by either side.

## What it is

A respondent opens a **session**: a title, a cap of 1 to 20 questions, a question fee, a challenge bond, a stake from
its credit, and three windows (asking, answering, challenging). The stake is cut into one **reserve** per question
slot, `stake // cap`, so it always covers every question the session can take.

1. **Ask.** Anyone but the respondent pays the fee with `ask` and posts one question: one line, at most 280
   characters, stored on chain. At most 3 per address; the same question (case and spacing aside) is taken once.
   A payable call never raises: a refused question gets its value back in the same transaction.
2. **Reply.** Before the answer deadline the respondent posts one reply per question with `answer`, or refuses openly
   with `decline` and a short note. A decline settles at once: the fee goes back to the asker and the reserve back to
   the respondent. No model is asked.
3. **Challenge.** Inside the challenge window the asker of an answered question, and nobody else, may challenge the
   reply ONCE with a short reason, staking the challenge bond from its credit. One consensus round reads it.
4. **Settle.** Anyone may settle a question left without a reply once the answer deadline has passed (the fee and
   half the reserve to the asker, the other half back), and an answer nobody challenged once the window has ended
   (the fee and the reserve to the respondent). `close` returns the stake no question used.
5. **Scorecard.** Every session keeps public counters, readable in one view: asked, answered, declined, evasive,
   unanswered, unclear, challenged, open.

## How consensus is used

There is one consensus round, and only `challenge()` runs it: one `gl.vm.run_nondet(leader_fn, validator_fn)` block
with the file's only two `exec_prompt` calls inside its leader closure.

Every node asks one closed question about the reply, twice:

> Does the REPLY give the asker the information the QUESTION asks for, openly decline to give it, or appear to
> answer while not giving it? Answer with ANSWERED, DECLINED or EVASIVE.

once with the QUESTION block shown first and once with the REPLY block shown first. Each answer is read strictly (a
JSON object whose `answer` is one of the three tokens, nothing fished out of prose) and the two combine into one
mark: `A`, `D` or `E` when both orders gave that token, `U` otherwise. The stored value is
`{"mark": <one character>, "fp": <16 hex>}`, where `fp` is the start of the sha256 of the exact question, reply and
reason. Each validator reruns the whole leader and compares that dict by **exact equality**: no tolerance, no
partial credit, and a validator whose own model call fails disagrees instead of escaping. A leader whose model call
failed is never agreed with, so nothing is stored.

| mark | outcome | the asker | the respondent |
|---|---|---|---|
| `A` | answered | loses the bond to the respondent | the fee, the reserve and the bond |
| `D` | declined (an honest refusal) | the fee back, keeps the bond | the reserve back |
| `E` | evasive | the fee back, keeps the bond, takes the **whole reserve** | nothing |
| `U` | unclear: the reply stands | keeps the bond | the fee and the reserve |

The question, the reply and the reason reach the prompt fenced (`<` and `>` replaced, never deleted, so the length
is kept), capped, on their own lines between delimiter lines the contract writes and tags with the block's own
sha256, under a warning that all three are untrusted and that each side has money on the answer. The model never
sees an amount, an address or a clock.

## Why this has to be on GenLayer

Whether a reply gives what was asked is a reading of two texts, not a computation, so a normal contract cannot
settle it, and a single server that settles it can be leaned on by either side. Here every validator reads the same
pair independently, in both orders, and the money moves only on what a majority stored. The respondent cannot choose
who judges, and the asker cannot ask again until the answer suits.

## Who may do what

| Write | Who |
|---|---|
| `deposit`, `withdraw` | anyone, for its own credit |
| `open_session` | anyone; the sender becomes the respondent |
| `ask` | anyone but the respondent, at most 3 per address per session |
| `answer`, `decline` | the respondent, once per question, before the answer deadline |
| `challenge` | the asker of that question, once, inside the window |
| `settle` | anyone, after the deadline that applies |
| `close` | anyone, after the asking window, once every question is settled; credits only the respondent |

A static test lists every write that is not gated by its sender, with the reason, and fails on any new one.

## The money

For one question slot the respondent's position, from best to worst: **answer** (earns the fee), **decline** (earns
nothing, loses nothing), **say nothing** (loses half a reserve), **evade and be caught** (loses the whole reserve).
The asker risks its bond only by challenging a reply that really answered.

### Every settlement is bounded

Every call settles at most one question in O(1); `close` returns `stake - asked * reserve` without a loop; the
scorecard is a set of counters. No call walks the questions or the askers, and a static test checks there is no loop
in any settlement path. Payable calls (`deposit`, `ask`) never run the model and never raise.

## The limits, stated plainly

- The validators judge whether the reply gives what the question asks for, **not whether it is true**. A precise
  falsehood reads ANSWERED.
- Anyone may ask, so many addresses can fill the cap; each pays the fee, which the respondent earns by answering.
- A respondent that colludes with an asker can get a dodge waved through unchallenged; only that asker could have
  claimed the reserve.
- A round no majority carries stores nothing and may be sent again; a stored challenge is final for that reply.

## What is in this repository

| Path | What |
|---|---|
| `contracts/evasive.py` | the contract |
| `CONTRACTS.md` | purpose, consensus, prompt, state, methods, reuse |
| `DECISIONS.md` | what was chosen and refused, and the facts measured on Studio |
| `tests/test_pure.py` | the offline suite: a GenVM v0.4 stub and a simulated network where every node has its own scripted model |
| `tests/MUTATIONS.md`, `tools/mutate.py` | every defence removed in turn, and the test that caught it |
| `tests/on_chain/smoke.mjs`, `tests/on_chain/smoke-run.log` | the on-chain run and its log |

## Running it

```bash
pip install -r requirements-dev.txt
pytest tests/ -q                                # 97 passed, no network
python tools/mutate.py                          # 99 / 99 killed; rewrites tests/MUTATIONS.md
genvm-lint check contracts/evasive.py           # validation passes; the only findings are E014 false positives
npm ci && node tests/on_chain/smoke.mjs         # the on-chain run against Studio, about an hour and a half
```

## Network

GenLayer Studio, `studio.genlayer.com`, chain 61999, Studio v0.123, GenVM v0.4 (runner
`py-genlayer:kzybg95x1gn21dw72m7hyg0maaap04n4nx55j9yt6fkdqxtz6bz0`), genlayer-js 2.0.0 with fees on every deploy and
write.

## Evidence

Run on 2026-12-02 on GenLayer Studio (chain 61999, Studio v0.123, GenVM v0.4) by `tests/on_chain/smoke.mjs` with genlayer-js 2.0.0, from five accounts generated for this run and funded from the Studio faucet: RESPONDENT holds the session, ANA, BO and CY ask, STRANGER is anyone else. **43 passed, 0 failed**; 35 in 35 steps; sent a second time: none. Every transaction carried fees quoted by `estimateTransactionFees`, and every step was checked for its status and its execution result. The whole log is `tests/on_chain/smoke-run.log`.

- Evasive register: [`0x3Ac202053f46FD415EcFB3De6135d508B352d9Af`](https://explorer-studio.genlayer.com/address/0x3Ac202053f46FD415EcFB3De6135d508B352d9Af)
- deployed code read back with `gen_getContractCode`: 50341 bytes, sha256 `89d6e94d98f81e39d873c2544fc886f0914cd39ed8817a56d2d732f96ad68d01`, byte for byte `contracts/evasive.py`: **True**
- the deployed bytes, linted with `genvm-lint check` (genvm-linter 0.11.1rc2): validation passes; the only lint findings are the two E014 false positives on `@gl.storage.allow` described in `DECISIONS.md`
- the three challenges: question 1 mark `A` **answered**, 3 agree, 1 disagree, 1 idle (ANA's 0.05 GEN bond, the 0.1 GEN fee and the 0.075 GEN reserve to RESPONDENT); question 2 mark `D` **declined**, 3 agree (BO's fee back, the reserve back to RESPONDENT); question 3 mark `E` **evasive**, 3 agree (CY takes the fee back and the whole 0.075 GEN reserve). Question 5 openly declined, question 4 settled **unanswered** (ANA 0.1375 GEN), question 6 answered and never challenged; the second challenge, the non-asker challenge, the late answer and the stranger's calls all refused. Scorecard: asked 6, answered 2, declined 2, evasive 1, unanswered 1, challenged 3. `close` returned the 0.15 GEN of unused stake; the contract ends holding 0
- fees actually paid by the five accounts over the run: 0.003087 GEN in all (read from each transaction's fee accounting; every wallet check below includes them)

| check | by | transactions | status / execution | votes |
|---|---|---|---|---|
| RESPONDENT deploys contracts/evasive.py with quoted fees: FINALIZED, FINISHED_WITH_RETURN | RESPONDENT | [0x77945de6…](https://explorer-studio.genlayer.com/tx/0x77945de67d61e46bc89f0678c690dff05f0744b419a2d4f7fcf278638a94433d) | FINALIZED FINISHED_WITH_RETURN | 3 agree, 0 disagree, 2 idle |
| RESPONDENT deposits 0.6 GEN of credit, the stake | RESPONDENT | [0xba25fd93…](https://explorer-studio.genlayer.com/tx/0xba25fd93a5ff3c709569bd61ea8406fc29f98430d1fbd4353d77fd012c12e3ce) | FINALIZED FINISHED_WITH_RETURN | 3 agree, 0 disagree, 2 idle |
| ANA deposits 0.05 GEN of credit, one challenge bond | ANA | [0x6cbe8cc6…](https://explorer-studio.genlayer.com/tx/0x6cbe8cc6cddd55154d6e7e91803fb89cd1278ec6bd2f69283b2ba108c0d66d4a) | FINALIZED FINISHED_WITH_RETURN | 3 agree, 0 disagree, 2 idle |
| BO deposits 0.05 GEN of credit, one challenge bond | BO | [0x1fdb5af5…](https://explorer-studio.genlayer.com/tx/0x1fdb5af56489e87b4be47659f670a4be3385303d51ff302d30fbd9a626e3bdea) | FINALIZED FINISHED_WITH_RETURN | 3 agree, 0 disagree, 2 idle |
| CY deposits 0.05 GEN of credit, one challenge bond | CY | [0xad58e287…](https://explorer-studio.genlayer.com/tx/0xad58e2877b460c67529772776d7aeb850f3f8b265050e3ea315c173d81e21f52) | FINALIZED FINISHED_WITH_RETURN | 3 agree, 0 disagree, 2 idle |
| RESPONDENT opens S1, "Tidewell app: questions on the next release": cap 8, the 0.6 GEN stake from credit, a 0.075 GEN reserve per slot | RESPONDENT | [0x4b1a2607…](https://explorer-studio.genlayer.com/tx/0x4b1a26076a56e01885399145e9803038e0597b623f42087e1809dff1605444d4) | FINALIZED FINISHED_WITH_RETURN | 3 agree, 0 disagree, 2 idle |
| RESPONDENT tries to ask its own session: refused, the 0.1 GEN back in the same transaction | RESPONDENT | [0x4e363eef…](https://explorer-studio.genlayer.com/tx/0x4e363eef7024adb08919b6efaecc66baf82dd7f7d86f46cd6c6b5b95fc1e598f) | FINALIZED FINISHED_WITH_RETURN | 5 agree, 0 disagree, 0 idle |
| STRANGER pays half the fee: refused, the 0.05 GEN back | STRANGER | [0x870b5978…](https://explorer-studio.genlayer.com/tx/0x870b59785e067e1a2a494367bbdf5d988461efb284e27828bc0f76d281f822ea) | FINALIZED FINISHED_WITH_RETURN | 3 agree, 0 disagree, 2 idle |
| ANA asks question 1, paying 0.1 GEN: "Will the next release keep tide tables for more than one har" | ANA | [0xdde2b9f7…](https://explorer-studio.genlayer.com/tx/0xdde2b9f73517bee47b9d2dcbb66f27c66a91b358f37ab9710776f6945249d7e8) | FINALIZED FINISHED_WITH_RETURN | 5 agree, 0 disagree, 0 idle |
| BO asks question 2, paying 0.1 GEN: "How many paying subscribers does Tidewell have today?" | BO | [0x45b485a9…](https://explorer-studio.genlayer.com/tx/0x45b485a9bfa03368b0c3c4be2a56aa8721bebc19a70c09c574699f360f4b2c0a) | FINALIZED FINISHED_WITH_RETURN | 3 agree, 0 disagree, 2 idle |
| CY asks question 3, paying 0.1 GEN: "On what date will the Android version of Tidewell be release" | CY | [0x6953b33b…](https://explorer-studio.genlayer.com/tx/0x6953b33b8c847091aa6668257d832904dc95f046574cf70525cf37cc9bcda613) | FINALIZED FINISHED_WITH_RETURN | 3 agree, 0 disagree, 2 idle |
| ANA asks question 4, paying 0.1 GEN: "Does Tidewell send my location to any company other than you" | ANA | [0xbccabbbe…](https://explorer-studio.genlayer.com/tx/0xbccabbbeaeeb19f5e496647b9837b27ff0a5e1f9879325d0df50259a4a877692) | FINALIZED FINISHED_WITH_RETURN | 4 agree, 0 disagree, 1 idle |
| BO asks question 5, paying 0.1 GEN: "Which company hosts the Tidewell servers?" | BO | [0x576f736f…](https://explorer-studio.genlayer.com/tx/0x576f736f5ef2780e08acefa4102792cb5ac0df580228f1dd7b7542cb17bd37b8) | FINALIZED FINISHED_WITH_RETURN | 3 agree, 0 disagree, 2 idle |
| CY asks question 6, paying 0.1 GEN: "Can I export my saved harbours to a file?" | CY | [0xf6b341ac…](https://explorer-studio.genlayer.com/tx/0xf6b341ac417a2c29e4a20e94558f4912f25c300436230791086b942d340ec6c6) | FINALIZED FINISHED_WITH_RETURN | 3 agree, 0 disagree, 2 idle |
| STRANGER asks question 1 again word for word: refused, the session holds it already, the 0.1 GEN back | STRANGER | [0xc3335580…](https://explorer-studio.genlayer.com/tx/0xc333558035598e65388814cef336fb14360314b4c11d2f0310c7c5b291c958b2) | FINALIZED FINISHED_WITH_RETURN | 3 agree, 0 disagree, 2 idle |
| STRANGER tries to settle question 4 before the answer deadline: refused | STRANGER | [0xc6d7d808…](https://explorer-studio.genlayer.com/tx/0xc6d7d80879c90e1cedd3187766608c47e870886282da7c8e9366e767549cd95e) | FINALIZED FINISHED_WITH_ERROR | 3 agree, 0 disagree, 2 idle |
| STRANGER tries to answer question 1: refused, only the respondent replies | STRANGER | [0x09a3a4ec…](https://explorer-studio.genlayer.com/tx/0x09a3a4ec064742d7fa86dc9ddc0af8c46ee18a236e81e7accf7598bedebfeab3) | FINALIZED FINISHED_WITH_ERROR | 3 agree, 0 disagree, 2 idle |
| RESPONDENT answers question 1: "Yes. The next release keeps tables for up to five harbours o" | RESPONDENT | [0x7a703d03…](https://explorer-studio.genlayer.com/tx/0x7a703d034da4d9329d04efbd5ccb5f005fa98e7524db62c91f78739210677364) | FINALIZED FINISHED_WITH_RETURN | 4 agree, 0 disagree, 1 idle |
| RESPONDENT answers question 2: "We do not share subscriber numbers, so I cannot give you tha" | RESPONDENT | [0x8f654788…](https://explorer-studio.genlayer.com/tx/0x8f6547882b63c50cd767e7ddf35e3183db2a4ab21a24a5b9e7fe183840b3f539) | FINALIZED FINISHED_WITH_RETURN | 3 agree, 0 disagree, 2 idle |
| RESPONDENT answers question 3: "We are very excited about Android, and the team is working h" | RESPONDENT | [0x376219b0…](https://explorer-studio.genlayer.com/tx/0x376219b0a6bd36fcdae15c6c27dfe488f43af768af9da3badedac3590aeacd98) | FINALIZED FINISHED_WITH_RETURN | 3 agree, 0 disagree, 2 idle |
| RESPONDENT answers question 6: "Yes: Settings, then Export, writes your saved harbours to a " | RESPONDENT | [0x20dc0b63…](https://explorer-studio.genlayer.com/tx/0x20dc0b63ff2ec43ee8151950fcff0e1cf9a957460125d81f26e5f8168516ffc9) | FINALIZED FINISHED_WITH_RETURN | 3 agree, 0 disagree, 2 idle |
| RESPONDENT openly declines question 5: settled at once, BO's 0.1 GEN fee back, the reserve back to RESPONDENT | RESPONDENT | [0x632d1de4…](https://explorer-studio.genlayer.com/tx/0x632d1de4823f3945be86e93b23e7ce41006eefb4ee75afe5d9d65f9714a2f546) | FINALIZED FINISHED_WITH_RETURN | 3 agree, 0 disagree, 2 idle |
| BO tries to challenge ANA's question 1: refused, only the asker challenges | BO | [0x15604c7c…](https://explorer-studio.genlayer.com/tx/0x15604c7c101aaf9591e498594a4af0b05e47235b30eaffce76fca982058a1369) | FINALIZED FINISHED_WITH_ERROR | 3 agree, 0 disagree, 2 idle |
| ANA challenges question 1: mark A, answered (want answered) | ANA | [0xea1bfff1…](https://explorer-studio.genlayer.com/tx/0xea1bfff13cc8ea55b4eaa16b6220d69cb592bdf6c4cd95e087b3371675b36aeb) | FINALIZED FINISHED_WITH_RETURN | 3 agree, 1 disagree, 1 idle |
| BO challenges question 2: mark D, declined (want declined) | BO | [0x987e1013…](https://explorer-studio.genlayer.com/tx/0x987e10134a5d7771f19a1dced9418604d03bb21197450fcb51f60ec8a345f26e) | FINALIZED FINISHED_WITH_RETURN | 3 agree, 0 disagree, 2 idle |
| CY challenges question 3: mark E, evasive (want evasive) | CY | [0xd9cd4bf9…](https://explorer-studio.genlayer.com/tx/0xd9cd4bf9d6af17fdcc98bc3fbb0e29cd3f6495671264572af55a2c7af1b2ed9d) | FINALIZED FINISHED_WITH_RETURN | 3 agree, 0 disagree, 2 idle |
| CY challenges question 3 again: refused, each reply is challenged once, no second roll | CY | [0xa46f16b1…](https://explorer-studio.genlayer.com/tx/0xa46f16b19415b63bfdbd477a5aa84a88672160faf7a8bdcd90f243a6840275f2) | FINALIZED FINISHED_WITH_ERROR | 3 agree, 0 disagree, 2 idle |
| RESPONDENT tries to answer question 4 after the deadline: refused | RESPONDENT | [0x0569f36f…](https://explorer-studio.genlayer.com/tx/0x0569f36fc55a667fc3f6141a4e2db301be4189d8ab9fdac8addfe95dd2856951) | FINALIZED FINISHED_WITH_ERROR | 3 agree, 0 disagree, 2 idle |
| STRANGER settles question 4: unanswered, ANA gets the 0.1 GEN fee and half the reserve (0.0375 GEN) | STRANGER | [0x63020079…](https://explorer-studio.genlayer.com/tx/0x630200791b626027ebab31b68291b609fa138fac797a2ea1059389d4c8add0bf) | FINALIZED FINISHED_WITH_RETURN | 3 agree, 0 disagree, 2 idle |
| STRANGER settles question 6, answered and never challenged: the fee and the reserve to RESPONDENT | STRANGER | [0xc4dddd20…](https://explorer-studio.genlayer.com/tx/0xc4dddd20cd7d09b45a69ab0d1b31029d3a6128463ff1e4ea4ec38d557bcbfbc8) | FINALIZED FINISHED_WITH_RETURN | 3 agree, 0 disagree, 2 idle |
| STRANGER closes S1: the unused stake (0.15 GEN, two slots never asked) back to RESPONDENT | STRANGER | [0xc1f9d680…](https://explorer-studio.genlayer.com/tx/0xc1f9d6805bc5ac2b3cca565bcac5022c4db90b741edb0f912ab44f22b0d2d6b8) | FINALIZED FINISHED_WITH_RETURN | 4 agree, 0 disagree, 1 idle |
| the code deployed at 0x3Ac202053f46FD415EcFB3De6135d508B352d9Af is byte for byte contracts/evasive.py |  |  |  |  |
| scorecard(S1) reads asked 6, answered 2, declined 2, evasive 1, unanswered 1, challenged 3, open 0 |  |  |  |  |
| question(Q3) keeps the question, the reply, CY's reason word for word, the mark and the fingerprint |  |  |  |  |
| session(S1) reads closed, nothing open, the stake accounted |  |  |  |  |
| rules() publishes the question word for word and the comparison |  |  |  |  |
| before the withdrawals the contract holds exactly the credit it owes, nothing in escrow |  |  |  |  |
| RESPONDENT withdraws 0.7375 GEN of credit, and its wallet shows it, less the fee | RESPONDENT | [0x159f5d6d…](https://explorer-studio.genlayer.com/tx/0x159f5d6da959370e7283e2e52823324a6ae006b9dc00bee0cfd28eb7135c2a8f) | FINALIZED FINISHED_WITH_RETURN | 3 agree, 0 disagree, 2 idle |
| ANA withdraws 0.1375 GEN of credit, and its wallet shows it, less the fee | ANA | [0x045b5c03…](https://explorer-studio.genlayer.com/tx/0x045b5c03304a28da83c9329761f75d43a792469872c98f2f8ca323b2ed87cb43) | FINALIZED FINISHED_WITH_RETURN | 4 agree, 0 disagree, 1 idle |
| BO withdraws 0.25 GEN of credit, and its wallet shows it, less the fee | BO | [0x5ac6746c…](https://explorer-studio.genlayer.com/tx/0x5ac6746c88a1af6322c24fe98b9b9ebe26c0f4f944aa33a7fc235bfc55a0b626) | FINALIZED FINISHED_WITH_RETURN | 4 agree, 0 disagree, 1 idle |
| CY withdraws 0.225 GEN of credit, and its wallet shows it, less the fee | CY | [0xfccc1a3c…](https://explorer-studio.genlayer.com/tx/0xfccc1a3c14b9b73f2339fccdfbd5c678711444716442f232e831ded5e60997cc) | FINALIZED FINISHED_WITH_RETURN | 5 agree, 0 disagree, 0 idle |
| the contract ends holding nothing, and stats() agrees: every deposit and fee went out to its owner |  |  |  |  |
| every wallet ends where the money table says: its own bonds, question fees and transaction fees included |  |  |  |  |

## Licence

MIT. See `LICENSE`.
