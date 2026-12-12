# Roadmap

Every visitor to [the game](https://3dcharacter.netlify.app/) trains their own AI, and everything it learns stays in their browser. The proposed aim of this roadmap is one shared AI that all visitors train together, so that it learns faster when more people are online.

Nothing in the code does that yet. Some of the groundwork also has to be repaired first: one level cannot be won from its starting position, and the AI often walks in circles. The tasks below fix the measurements, then the learner, then build the shared training.

Contributors can start on task 2 or 3 today. Task 10 is the turning point: it tests the shared-learning idea on one computer, before anyone pays for a server.

Written on 12 December 2026, from the code at commit `7d6909a` and the full commit history.

## What the project does today

**The game.** Three characters (Robot, Rolling Alien, Hopper) move on a 17 by 17 grid and break 8 pillars. There are 8 levels with mud, pits, ice and walls. The rules are in [world.ts](src/ai/world.ts).

**The AI.** Each character has its own small neural network of about 15,000 numbers (weights). It learns by trial and error using a Deep Q-Network (DQN), a method that estimates how much future reward each move will bring. The code is written from scratch in [dqn.ts](src/ai/dqn.ts).

**Where learning happens.** The network trains inside the visitor's own browser and is saved there, in `localStorage`. The only things the game downloads are its own files, including a trained network for each character and saved results. It sends nothing back, so two visitors never help each other.

**How well it plays.** The three trained networks that ship with the game were tested from every starting cell that can be won. The last column makes 1 move in 20 random.

| Character | Wins, averaged over 8 levels | Worst level | Wins with 5% random moves |
|---|---|---|---|
| Robot | 72% | Ice rink, 8% | 87% |
| Rolling Alien | 92% | Ledges, 64% | 95% |
| Hopper | 71% | Ledges, 45% | 89% |

## What the goal seems to have been

The history shows a smaller goal than shared learning:

- **November 2024:** the first README asks the player to "destroy as many pillars as possible". An AI player was added two days later.
- **January 2025:** the README says the primary goal is to minimise the time the AI takes to destroy all the pillars. It also says work paused because the AI got stuck after about 4 pillars.
- **December 2026:** the stuck AI was fixed, and the project grew into levels, three characters and experiments on what the AI remembers and forgets.

A search of every commit found no networking code. The project's owner, Richard Djarbeng, thinks learning across browsers was the original aim but is unsure, and the repository has no record of it. This roadmap plans for that aim, and task 1 asks him to confirm it.

## What is uncertain or weak

### Faults found while writing this

- **F1. Level 4 (Dead ends) cannot be won from its starting position, by any character or any human player.** The walls close off the middle completely. A solver that searched every reachable situation confirmed it.
- **F2. Other starts are impossible too.** The Rolling Alien cannot move if it starts at rest on ice. The Hopper cannot win Ledges from the middle. Every level and character not listed here can be won from every start.

  | Level | Robot | Rolling Alien | Hopper |
  |---|---|---|---|
  | Dead ends | 136 of 169 starts can be won | 164 of 197 | 164 of 197 |
  | Ice rink | all | 115 of 195 | all |
  | Ledges | all | all | 100 of 117 |
  | Gauntlet | all | 193 of 211 | all |

- **F3. The published results include those impossible starts, so some README conclusions are in doubt.** The README says the Robot is best on Dead ends, with 92%. That is the highest score possible there, and the other two can reach only 88%. It also compares the Rolling Alien's 49% on the Ice rink with the Hopper's 82%, but the Alien's highest possible score is 63%.
- **F4. The AI gets stuck in loops.** In all 876 failed games in the test, it returned to an exact situation it had already been in. A few random moves raise the average, as the table above shows, but they hurt on the narrow paths of Ledges for the Robot and the Alien. This looks like the same problem as [issue 2](https://github.com/RDjarbeng/3d-character-game/issues/2).
- **F5. Reloading the page disrupts learning.** The network is saved, but its memory of past moves is lost. A new network waits for 1,000 moves before it learns. A reloaded one starts after 4, so its first updates come from a handful of nearly identical moves.

### Weak evidence

- **F6. Three repeats are too few.** Trained the same way three times, on a random mix of levels, the Robot ended with 92%, 8% and 0% on the Ice rink.
- **F7. The AI is tested on the levels it trained on.** Nobody knows how it would do on a level it has never seen.
- **F8. The learning method is about ten years old.** It is [Double DQN](https://arxiv.org/abs/1509.06461), published in 2015, and has never been compared with a newer method here.
- **F9. There are no automatic tests.** A check of the network's arithmetic exists (`gradCheck`) but nothing runs it. It passes when run by hand.

### Open questions about shared learning

- **F10. It is unknown whether more browsers would speed this up.** On one processor core, the AI can play about 365,000 moves a second when it isn't learning. With learning switched on, that falls to about 4,200, so updating the network takes about 99% of the time. If 100 visitors only sent in their moves, they would all wait on the one computer doing the updates. Visitors need to share the updating work too.
- **F11. On-screen training is slow.** At the top speed setting (32x) the game makes at most 384 moves a second, about a tenth of what the same code manages without drawing.
- **F12. The game may be too small to need a crowd.** If one laptop can master the game in minutes, a crowd has nothing to add. The game has to get harder as the method improves.

## What "state of the art" should mean here

A 15,000-weight network on a small grid will not set records on the standard benchmarks. Three targets are realistic, and each can be checked:

- **Method:** it uses a current learning algorithm, chosen by a fair comparison.
- **Generalisation:** it plays levels it has never seen.
- **Shared training:** there is a measured curve of learning speed against the number of browsers.

Parts of the third target have been done. [JSDoop](https://arxiv.org/abs/1910.07402) trained a text-predicting network with up to 32 volunteers' browsers. [INTELLECT-2](https://arxiv.org/abs/2505.07291) used reinforcement learning on a large language model across volunteers' machines. A short search found no public example of visitors' browsers jointly training a game-playing AI. Task 11 includes a proper search before anyone claims to be first.

## Tasks, in order

Sizes are rough guesses: small is an evening or two, medium is a week or two of spare time, large is longer. Tasks 2, 3 and 15 suit a first contribution.

| Task | Size | Needs first | Start in |
|---|---|---|---|
| 1 Confirm the goal | small | Richard | `readme.md` |
| 2 Winnable levels | small | nothing | `src/ai/world.ts` |
| 3 Automatic tests | small | nothing (solver check needs 2) | `src/ai/`, new `.github/workflows` |
| 4 Proper measurement | medium | 2 | `src/ai/curriculum.ts`, `scripts/` |
| 5 Background training | medium | nothing | `src/game/session.ts`, `src/ai/trainer.worker.ts` |
| 6 Fix the loops | medium | 4 | `observe()` in `src/ai/world.ts` |
| 7 Compare algorithms | large | 4, 6 | `src/ai/dqn.ts` |
| 8 New levels | medium | 2, 4 | `src/ai/world.ts` |
| 9 Choosing levels | medium | 8 | `src/ai/curriculum.ts` |
| 10 Simulated crowd | large | 4 | new script in `scripts/` |
| 11 Literature search | small | nothing | new file in `docs/` |
| 12 Server | large | 10, Richard for cost | new folder |
| 13 Protection | medium | 12 | server |
| 14 Consent | small | 12 | `src/App.tsx` |
| 15 Fast loading | small | nothing | `vite.config.ts`, `src/App.tsx` |
| 16 Show the crowd | medium | 12 | `src/components/` |
| 17 Real speed-up | medium | 12 to 14 | `scripts/` |
| 18 Open to others | medium | 17 (licence: now) | repository root |
| 19 Scale up | large | 17 | `src/ai/` |

### Stage 1: make the results trustworthy

1. **Confirm the goal.** Richard decides whether shared learning across browsers is the main aim, and adds one sentence saying so to the README.
   *Done when:* the README states the goal.

2. **Make every level winnable.** Open the walls on level 4, and remove or repair the other impossible starts. Add a solver that searches every start for every character.
   *Done when:* the solver reports that every allowed start, including each level's own starting position, can be won.

3. **Add automatic tests that run on every push.** Include the solver, the arithmetic check, a same-seed-same-result check, and a short training run that must clear level 1.
   *Done when:* a broken rule or a broken learner turns the build red on GitHub.

4. **Measure properly.** Test from every start, and report the number of moves against the fewest possible from the solver. Use at least 10 repeats per result, with the uncertainty shown as [Agarwal and others recommend](https://arxiv.org/abs/2108.13264).
   *Done when:* the README table is regenerated with the repaired levels, and any conclusion that no longer holds is removed (see F3).

### Stage 2: build a stronger learner

5. **Move live training off the screen's thread and fix reloading.** Run the learner in a background worker, as the Training Lab already does. After a reload, refill the memory before learning resumes.
   *Done when:* training speed no longer depends on drawing, and a reload causes no drop in wins.

6. **Find out why the AI loops, then fix it.** It sees only the nearest pillar and has no memory, so different situations can look identical. Test three changes separately: show it all remaining pillars, show it its last few positions, and give it a [recurrent network](https://arxiv.org/abs/1507.06527), which has a memory.
   *Done when:* it wins at least 95% of winnable starts on every level without random moves, or the README explains what still blocks it.

7. **Compare modern algorithms fairly.** Test the current DQN against [PPO](https://arxiv.org/abs/1707.06347), a widely used standard, and [PQN](https://arxiv.org/abs/2407.04811), a simpler relative of DQN that drops the memory of past moves. Try PQN first, because a browser then has less to store and send. Give each the same computing time and the same amount of tuning.
   *Done when:* one is chosen from a chart of wins against both moves and time.

8. **Generate new levels and test on unseen ones.** Build random levels, keep those the solver can win, and set some aside that are never used for training. Begin with 1,000 for training and 200 set aside, then raise the first number until wins on unseen levels stop improving. [The Procgen study](https://arxiv.org/abs/1912.01588) found that its agents needed as many as 10,000 training levels, so the number may have to grow a lot.
   *Done when:* the main score in the README is the win rate on unseen levels.

9. **Choose training levels by how much the AI can learn from them.** Compare random choice with [Prioritized Level Replay](https://arxiv.org/abs/2010.03934), which returns to the levels where the AI still has most to learn.
   *Done when:* the better choice on unseen levels is the default.

### Stage 3: prove that more browsers help, before building a server

10. **Simulate the crowd on one computer.** Run 1, 2, 4, 8 and 16 simulated browsers, each with its own copy of the network. Begin with the Robot alone, so there is one shared network; the others can follow with one each. Include slow browsers and ones that leave halfway. Compare three ways of sharing:
    - **Averaging networks:** each browser trains alone for a while, then the copies are averaged ([federated averaging](https://arxiv.org/abs/1602.05629), and [DiLoCo](https://arxiv.org/abs/2311.08105) for the version with rare syncing).
    - **Sharing scores:** each browser tries a slightly altered network and sends back only its score ([evolution strategies](https://arxiv.org/abs/1703.03864)). This sends the least data, but usually needs many more games.
    - **Sharing moves:** browsers play and one central computer learns ([Gorila](https://arxiv.org/abs/1507.04296) and [IMPALA](https://arxiv.org/abs/1802.01561) are the models). F10 suggests this will help least.

    *Done when:* there is a chart of time to reach a fixed win rate against the number of browsers. **Continue only if 8 browsers get there at least twice as fast as 1.** Real connections will lose some of the gain, so anything smaller could vanish in practice. If it falls short, make the game harder (task 8) or change the method, and repeat once. If it still falls short, publish that result and keep the project as a place to watch and study learning in one browser.

11. **Search the literature properly.** Look for earlier browser-based and volunteer reinforcement learning, starting with JSDoop, INTELLECT-2 and [Distributed Deep Learning in Open Collaborations](https://arxiv.org/abs/2106.10207).
    *Done when:* a short note says what has been done and what this project would add.

### Stage 4: build shared learning

12. **Build a small server that holds the shared network.** Browsers download the latest version, train, and send back their change. One network is about 60 KB in compact form, against about 300 KB as saved today. [Cloudflare Durable Objects](https://developers.cloudflare.com/durable-objects/) is one candidate for hosting. Agree the cost with Richard before anything paid is switched on.
    *Done when:* two browsers on different networks improve the same model, and the game still works when the server is down.

13. **Protect the shared network from bad updates.** Anyone can send anything to a public server. Limit the size and rate of updates, and test each new version on fixed levels before it replaces the old one. Testing one character from 24 starts on each of 8 levels, at up to 300 moves a game, is at most 57,600 moves and takes under a second. Keep old versions so a bad one can be undone, and compare plain averaging with [methods built to tolerate faulty workers](https://arxiv.org/abs/1703.02757).
    *Done when:* a deliberate attack by 2 browsers in 10 fails to lower the score.

14. **Ask visitors first.** Shared training uses their processor and battery, so it must be off until they press a button. Say what is sent (network changes, with no personal data), and provide a stop button and a limit on processor use.
    *Done when:* nothing trains for the crowd or leaves the browser without a click.

15. **Get visitors to training quickly.** [Issue 1](https://github.com/RDjarbeng/3d-character-game/issues/1) reports a 40-second load in 2024, and the main script is now 1.5 MB. Measure it again, split the script and load the Lab and charts only when opened.
    *Done when:* the game can be played within 5 seconds on an ordinary phone connection.

16. **Show the crowd learning.** Display how many browsers are training now, the shared network's score over time, and what this visitor has contributed.
    *Done when:* a visitor can see that their computer helped.

### Stage 5: test the claim in public

17. **Measure the real speed-up.** Repeat task 10 with real browsers on real connections, and set the results beside the simulation.
    *Done when:* the README can answer "does it learn faster with more people online?" with a chart and its uncertainty, whichever way it turns out.

18. **Open it to others.** Add a licence (there is none today, so others have no clear right to reuse the code), a contributor guide, and one command that reproduces each chart. Publish a write-up, including what failed.
    *Done when:* someone else has reproduced the main chart.

19. **Scale up only if the results call for it.** If bigger networks win more on unseen levels, move the arithmetic to the graphics card with [WebGPU](https://developer.mozilla.org/en-US/docs/Web/API/WebGPU_API). At the present size the processor may well be faster, so measure first.
    *Done when:* a larger network trained by the crowd beats the small one on unseen levels.

## Trying the main idea early

A rough version of task 10 can be tried right after task 4, before the rest of stage 2. It needs no server and no money, and it shows early whether the shared-learning idea is worth building.

## How the numbers here were measured

The solver and the timing script were temporary and are not in the repository; tasks 2 and 4 add permanent versions. The solver tried every reachable combination of position, speed and pillars left, and assumed mud always lets go, which does not change whether a level can be won. Win rates used the networks in `public/models` with the game's 300-move limit. Timings are from one run in Node on a Windows PC; other computers will differ. The Robot's three Ice rink results come from `public/results/curriculum-walker.json`.
