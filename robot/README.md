# The robot

PoWBoT's mascot, live in 3D on the homepage and the About page. Plain WebGL 2, no library.

| File | Does |
|---|---|
| `robot-site.js` | Puts him on a page: loads the other two only after the page has finished, and only near the screen. Its settings are at the top |
| `robot.js` | Draws and moves him. The numbers to tune are at the top of `startRobot` |
| `robot-model.js` | His shape, packed. Made in Blender, not edited by hand |

`images/PoWBoT_robot_still.webp` is the pose he starts from. It shows until he is ready, and stays
for visitors who ask for less data or less motion, who have screen effects off, or whose browser
can't draw him. If `robot.js` or the model changes, take the still again so the two match.

He moves for more than 5 seconds, so he always has a pause button. The browser remembers a pause (`pb-robot` in
localStorage) on both pages until play is pressed; he still loads, so play starts him at once.
