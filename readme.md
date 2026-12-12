# 3D Game with Three.js and Reinforcement Learning

Watch a neural network learn 8 levels from scratch in your browser, as one of three characters that each move in their own way, and see it forget the early levels if you train it in order. Built with Three.js and React; the reinforcement learning (RL) code is written from scratch in TypeScript.

## Project Overview

To run it: `npm install`, then `npm run dev`, and open http://localhost:5173.

The game has 8 levels. Each one has the same 8 pillars around the arena and a different floor: mud, pits, ice, walls, narrow ledges. Break every pillar to clear the level. You can play any of three characters yourself with the arrow keys, or press the robot button and watch an AI learn to play from nothing.

| Level | Name | What it asks for |
|---|---|---|
| 1 | First steps | Walk to the pillars. |
| 2 | Mud | Find the dry way round. A move that starts in mud fails 3 times in 4. |
| 3 | Moat | A ring of pits with two bridges. Walk away from the goal to reach a bridge. |
| 4 | Dead ends | Walled cups in front of four pillars. Back out of a dead end. |
| 5 | Ice rink | Ice keeps you sliding; only two edges of the rink have no pits. |
| 6 | Ledges | Zig-zag paths one cell wide over pits. |
| 7 | Stepping stones | A checkerboard of pits that only a jump can cross, plus one long walking route. |
| 8 | Gauntlet | Everything at once. |

The three characters move in different ways, so each has levels it finds easy and hard:

- **Robot (walker)**: one cell per step and stops dead. Slides across ice. Cannot cross a gap.
- **Rolling Alien (roller)**: pushes to build speed up to 2 cells per step and keeps rolling. Its eye is a lump: rolling sideways it vaults over it and hops, and at full speed the lump bounces it over a one-cell gap. No grip on ice; mud stops it.
- **Hopper**: jumps two cells, clearing a gap or a mud cell in between, then needs one step to wind up again. Grips ice.

## The AI: one network per character, learning as it plays

Each character has one neural network (a Deep Q-Network): 163 inputs, two hidden layers of 64 units and 4 outputs, about 15,000 weights. It starts untrained: the first episodes are random moves, and you can watch it improve. At 32x speed an untrained Robot clears level 1 within about 20 seconds (roughly 5,000 steps). The network panel at the bottom right, shown while the AI plays, also has "Use offline-trained model": a network already trained on all 8 levels, if you would rather start from one that clears most of them.

The network sees what is around it and nothing else:

- the 5 by 5 patch of floor around it (mud, pit, ice, wall, pillar),
- range sensors in 8 directions that report how far away the nearest pit, wall, mud and ice are,
- the direction and distance to the nearest pillar,
- its own motion (the roller's speed, whether the hopper is winding up).

Nothing in that tells it which level it is on, so the same network can play every level, and anything it learns on one level can be used on the next. It is rewarded for breaking pillars, pays a small cost per step, and gets a little reward for each step that brings it closer to the nearest pillar. With "Next level at 8 of 10" ticked, it moves up a level once it clears 8 of its last 10 episodes, so you can watch it work through the game.

## What the experiments show

`npm run curriculum` trains every character on all 8 levels and spends the same number of training steps (30,000 per level) four ways:

1. **In order**: one network through levels 1 to 8, the way a player would progress.
2. **In order with rehearsal**: the same, but on each new level half the episodes replay a random earlier level.
3. **Mixed**: one network that gets a random level every episode, from the start.
4. **Fresh**: a new network for each level, trained only on that level. This is the comparison point: eight specialists.

Each run is repeated with 3 random seeds. Success is the share of 24 fixed start cells from which the network clears the level within 300 steps, with no random moves. The Training Lab draws all of it ("Levels and bodies" tab). The table gives average success over the 8 levels. For the first three columns, the one network left at the end of training is tested on every level. For the fresh column, each level's network is tested on its own level. The script never trains.

| Character | In order | In order with rehearsal | Mixed | 8 fresh networks, one per level | Script (no learning) |
|---|---|---|---|---|---|
| Robot | 16% | 48% | 64% | 66% | 42% |
| Rolling Alien | 75% | 84% | 85% | 79% | 72% |
| Hopper | 36% | 69% | 70% | 74% | 83% |

What this shows:

- **Training in order forgets.** After level 8, the Robot's network clears level 1 from only 36% of starts and Mud from none. It had 100% and 64% on those levels when it finished them. This is catastrophic forgetting: new levels overwrite what the network learned on old ones.
- **Mixing levels prevents it.** One network that sees a random level every episode ends up about as good as eight separate networks, one per level. Rehearsing old levels gets the Robot about two-thirds of the way (16% to 48%, against 64% mixed) and the other two all the way.
- **Earlier levels give a head start, but not a faster finish.** After its first 3,750 steps on a new level, the network carried over from earlier levels already succeeds more often than a fresh one: Rolling Alien 51% against 28%, Hopper 34% against 4%. The Robot gets no head start (3% against 1%). Averaged over the whole training budget, none of them learns faster, and the Robot learns slower (30% against 36% on levels 2 to 8).
- **Each body has levels it is best at, though few hold up at 3 seeds.** Comparing fresh networks, three differences hold on every seed: the Robot is best on Dead ends (92%, where precise single steps matter), the Rolling Alien is best on Stepping stones (93%, bouncing over the gaps), and the Hopper beats the Rolling Alien on the Ice rink (82% against 49%). The other per-level rankings change from seed to seed.
- **Learning does not always beat a script.** For the Robot and the Rolling Alien, the learned network beats a hand-written "head for the nearest pillar" script. For the Hopper the script wins (83%, against 70% for the mixed network and 74% for fresh ones), because its jumps clear most hazards without any planning.

These numbers come from 3 seeds and vary a lot between them: one network's final success on a level can differ by up to 75 points from seed to seed (the Robot on the Ice rink). Trust the averages over all 8 levels more than any single level. To rerun: `npm run curriculum -- run walker 1` for each character and seed (each run took about 27 minutes, with all 9 running at once on a 12-thread CPU), then `npm run curriculum -- merge`. The offline models come from `npm run train-models -- walker` (and `roller`, `hopper`), trained the mixed way.

## Diagnostics mode (press D)

Diagnostics shows what the network sees and how it decides, live:

![Diagnostics mode: the network's view, Q-values and loss on the left, values painted on the floor, learning curve on the right](docs/diagnostics.png)

- The 5 by 5 patch of floor the network sees, its motion, and the distance to the nearest pillar.
- The four Q-values for the current position (the network's estimate of future reward for each move) and whether the last move was random or chosen.
- The training loss, the replay memory size and the exploration rate.
- On the floor, the network's value of standing on each cell, a cone for the move it would make there, and its recent path. This redraws as it learns.

## Training Lab (press L)

The Lab has two sections. "Levels and bodies" shows the results above. "Open floor experiments" holds the first round of experiments, done on level 1 with a simple table of Q-values instead of a network. They run in a background thread, repeat each variant with several random seeds and draw a 95% confidence band:

![Training Lab: results across levels and characters](docs/training-lab.png)

| Experiment (seeds, episodes) | What it compares | Result |
|---|---|---|
| Hitbox shift (8, 400) | The Robot breaks a pillar from 1.05 units away, the Alien from 0.9. This trains with one and tests with the other, like training on one body and deploying on another | Trained and tested as the Alien: 100% on every seed. Trained as the Robot and tested as the Alien: 94.5% (plus or minus 2.8) |
| Reward shaping (8, 400) | No shaping, the textbook discounted shaping from [Ng, Harada and Russell (1999)](https://people.eecs.berkeley.edu/~pabbeel/cs287-fa09/readings/NgHaradaRussell-shaping-ICML1999.pdf), and the undiscounted shaping used here. Only the textbook form is guaranteed to leave the best policy unchanged | No shaping: 84.8%. Both shaped versions: 100%, so the undiscounted form did not hurt here |
| Q-learning vs SARSA (8, 400) | Q-learning, SARSA and Expected SARSA | All reach 100%; the area under the success curve is 96% to 98% for all three, within each other's bands |
| State representation x reward (5, 800) | A 25-state view against the exact position plus which pillars are left (about 74,000 states), each with and without shaping | Without shaping, the 74,000-state agent fails every test for 480 episodes and ends at 65%. With shaping, both reach 100% |

`npm run experiment` reruns these in the terminal with the same numbers.

## Features

- **Destruction Mechanics**: The game features dynamic explosions when the character impacts a pillar, enhancing the visual and interactive experience.
- **Scoring System**: Each pillar destroyed awards the player 100 points, encouraging efficiency and strategy in gameplay.

## Technologies Used

- **Three.js**: For rendering the 3D environment and characters.
- **ReactJS**: For managing the game's UI and state, if you're interested in contributing or experimenting with the RL agent.

## Getting Started

If you're interested in continuing the development or experimenting with the RL agent, here's what you need:

1. **Basic Knowledge**: Familiarity with ReactJS and 3D modeling would be beneficial.
2. **Environment Setup**: Ensure you have Node.js installed, then run `npm install` and `npm run dev`.

## Follow the Development

For updates and progress on this project, follow me on [X (formerly Twitter)](https://x.com/DjarbengRichard/status/1883970511312675302).

## Acknowledgements

The initial project implementation was made with [bolt.new](https://bolt.new). It has been modified with gemini (antigravity-google) and Claude (anthropic) since then
Developer: <a href="https://rdjarbeng.com">Richard Djarbeng</a>

---

Feel free to fork the repository, contribute, or reach out with suggestions or questions. Let's bring this game to its full potential!
