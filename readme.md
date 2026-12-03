# 3D Game with Three.js and Reinforcement Learning

Welcome to the repository for my 3D game project, which incorporates Three.js for 3D rendering and a reinforcement learning (RL) agent to enhance gameplay dynamics. This project features a robot and an 'alien' character navigating through a custom-designed 3D environment.

## Project Overview

- **Gameplay Objective**: The primary goal is to minimize the time it takes for the RL agent to destroy all the pillars within the environment. Each pillar, when destroyed, scores 100 points, adding a competitive edge to the gameplay.

- **Environment**: A 3D space where the robot and 'alien' character interact with pillars. Here's a visual representation of the game:
  ![Game Environment](https://github.com/user-attachments/assets/bacb732f-66fa-417e-9b86-0d1a4e79ad4c)

## Reinforcement Learning Agent

Each character learns by trial and error (tabular Q-learning) to find and smash all 8 pillars in as few steps as it can.

The agent sees one thing: where the nearest standing pillar is. The left-right gap and the forward-back gap are each rounded to one of 5 values (far left, left, level, right, far right, and the same for forward and back), which gives 5 times 5 = 25 states. It moves up, down, left or right. For training it gets +10 per pillar (the 100 points on screen are only the score), a cost of 0.05 per step, and the distance it closed toward the nearest pillar that step, which is negative when it moves away.

- Before you first see it, each agent practises for 400 episodes on a copy of the game that runs without graphics. This takes about a second. Exploration starts at 100% random moves and falls to 2% over 300 episodes.
- The Robot and the Alien each have their own agent, trained with their own hitbox. They used to share one table trained with the Robot's hitbox, and the Alien then got stuck one step short of pillars. The Robot hits a pillar from two steps away, so it seldom stands one step away and learns those states poorly; the Alien needs that last step every time.
- Press the robot button at the top right to let the AI play. It keeps learning, and each time it clears the board a new episode starts from a random cell. You can run it at 1x, 4x, 16x or 64x speed and watch its learning curve grow.

## Levels: when learning beats a script

On the open floor you could skip learning. A [ten-line script](src/ai/baselines.ts) that walks along the longer gap toward the nearest pillar clears every start in about 50 steps, with no training. The learning agent does slightly better (45 steps), but it needs training and the script does not.

Learning pays off when the level has rules the programmer did not write into the script. The game has three levels (pick one at the top of the screen). Nothing tells the script or the learner what the floor does:

- **Open floor**: nothing hidden.
- **Mud**: mud covers the straight roads out of the middle, and a dry route goes round it. A move that starts in mud fails two times in three, and you stay where you are.
- **Moat**: a ring of pits with two narrow bridges. Fall in and you start again from the middle. No pillar lines up with a bridge, so walking straight at a pillar always ends in a pit.

Each level compares the learning agent with two hand-made players. The **script** is the program above. The **planner** is handed the level's true rules and computes the route with the fewest steps on average (value iteration), so it is the best a player can expect to do. You can switch between all three under "Who plays" in the AI panel, or compare them in the Training Lab (the "Script vs learning" tabs).

The table gives results from 32 fixed start cells, averaged over 5 training seeds, after 2,000 training episodes. Success means clearing all 8 pillars within 300 steps; steps is the average number of steps to clear, with failures counted as 300. Every 100% below held on every seed.

| Level | Script | Learner A: cell + nearest pillar | Learner B: cell + pillars left | Planner (told the rules) |
|---|---|---|---|---|
| Open floor | 100%, 50 steps | 100%, 45 steps | 100%, 50 steps | 100%, 44 steps |
| Mud | 100%, 56 steps | 100%, 49 steps | 100%, 56 steps | 100%, 47 steps |
| Moat | 9% success | 85%, 102 steps | 100%, 52 steps | 100%, 46 steps |

On the Moat the script falls in, respawns and makes the same move again, so it almost never finishes. To succeed a player has to walk away from the pillar first, toward a bridge. Learner B works this out from falling, and ends within 6 steps of the planner without ever being told where the pits are. Training it takes about 1.5 seconds on a laptop (1,500 episodes). A script could only do the same if someone first mapped the pits and wrote the detour in by hand, and again for every new level.

What the learner does not find by itself is how to describe the situation. A person chose both state designs, and neither one wins everywhere:

- Learner A (2,312 states) shares what it learns across every set of pillars left, so it finds the dry route through Mud. On the Moat it reaches only 85%. The likely reason is that same sharing: standing on the same cell, heading for the same pillar, can call for a different bridge depending on which pillars are already gone, and A cannot tell those cases apart.
- Learner B (about 74,000 states) tells them apart and solves the Moat, but it has to learn each set of pillars left separately, so in 2,000 episodes it never finds the Mud route (56 steps, level with the script).
- The 25-state agent from the open floor sees only where the nearest pillar is, not the floor. On the Moat it reaches 73%: well above the script's 9%, short of 100% because it cannot see the pits.

In the game each level uses the learner that did best on it. With Learner B on every level, the learner still beats the script on the Moat and ties it elsewhere.

In short: use a script when you know the rules, and let the agent learn when the level has rules you did not write down.

## Diagnostics mode (press D)

Diagnostics shows what the agent knows and why it makes each move, live, while the AI or you are playing.

![Diagnostics mode: Q-values and last update on the left, value and policy painted on the floor, learning curve on the right](docs/diagnostics.png)

- The Q-values, exploration probability and visit count of each action in the current state.
- The last update written out step by step: the reward split into step cost, pillar bonus and shaping, the target, the TD error (how wrong the old estimate was) and the Q-value before and after.
- A trace of recent TD errors. When it flattens near zero, the agent has stopped being surprised and has converged.
- The whole policy as a 5 by 5 map of the 25 states. Click a cell to inspect it.
- The same policy painted on the arena floor: each tile is shaded by how much the agent values standing there, a cone shows the move it would make, and a line shows its recent path.

## Training Lab (press L)

The Lab answers questions about the agent with experiments, and draws the learning curves as they come in. It trains many fresh agents on the graphics-free copy of the game, in a background thread so the game stays smooth.

![Training Lab: learning curves with 95% confidence bands for four variants](docs/training-lab.png)

Every variant is trained from scratch several times with different random seeds, and every variant gets the same seeds, so any gap between curves comes from the variant itself. Each curve is the mean over seeds with a 95% confidence band. Progress is measured with a separate test in which the agent makes no random moves. **Success** is the share of 32 fixed start cells from which the agent clears all 8 pillars within 300 steps.

The table gives success after the last training episode, as the mean over seeds, with the 95% confidence interval after the plus or minus sign.

| Experiment (seeds, episodes) | What it compares | Result |
|---|---|---|
| Hitbox shift (8, 400) | Training with the Robot's hitbox against training with the hitbox the agent is tested on | Trained and tested as the Alien: 100% (plus or minus 0) on every seed. Trained as the Robot and tested as the Alien: 94.5% (plus or minus 2.8). Trained and tested as the Robot: 97.3% (plus or minus 2.9), with dips to about 60% late in training |
| Reward shaping (8, 400) | No shaping, the textbook discounted shaping from [Ng, Harada and Russell (1999)](https://people.eecs.berkeley.edu/~pabbeel/cs287-fa09/readings/NgHaradaRussell-shaping-ICML1999.pdf), and the undiscounted shaping the game uses | No shaping: 84.8%. Both shaped versions: 100%. The game skips the textbook form because it pays a little reward for standing still against a wall, which trapped the agent in earlier testing |
| Q-learning vs SARSA (8, 400) | Q-learning, SARSA and Expected SARSA | All reach 100%; at 8 seeds the differences are within noise |
| State representation x reward (5, 800) | The 25-state view against the exact position plus which pillars are left (17 by 17 cells times 256 pillar combinations, about 74,000 states), each with and without shaping | Without shaping, the 74,000-state agent fails every test for the first 480 episodes and ends at 65%. With shaping, both reach 100% |

The last row shows that a dense reward and a good state design can stand in for each other. Without shaping, the agent only learns about a state after it stumbles onto a pillar from there by chance. With 74,000 states that takes hundreds of episodes, while the 25-state view reuses what it learns at one pillar for all the others. With shaping, a single visit already tells the agent which way is closer, so the big table catches up. In practice: if you cannot design a compact state, shape the reward, and the other way round.

You can download the raw runs as CSV, or run the same experiments in the terminal and get the same numbers:

```bash
npm run experiment            # all four experiments
npm run experiment hitbox     # one experiment; IDs: hitbox, shaping, algorithms, representation
```

## Features

- **Lumpy Alien**: the Rolling Alien's eye is a lump that sticks out past its body. Rolling forward or back it moves smoothly; rolling sideways the lump catches the floor once per turn, so the Alien vaults over it, hops, spins in the air and lands with a small bounce. The game runs at 12 steps a second with smooth animation in between, slow enough to see each turn. The lump is cosmetic: the hitbox and the AI's moves are unchanged, so it makes no difference to learning.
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
