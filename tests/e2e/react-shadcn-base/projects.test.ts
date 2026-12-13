import { expect, test } from 'vitest';
import { changeStatus, projects, visibleProjects } from '../../../examples/react-shadcn-base/src/board/projects';

test('review and shipped filters partition the board for every combination of shipped projects', () => {
  for (let mask = 0; mask < 2 ** projects.length; mask++) {
    const shipped = projects.filter((_, i) => mask & (1 << i));
    const names = shipped.map((project) => project.name);
    expect(visibleProjects('All', names)).toEqual(projects);
    expect(visibleProjects('Shipped', names)).toEqual(shipped);
    expect(visibleProjects('In review', names)).toEqual(projects.filter((project) => !shipped.includes(project)));
    for (const { name } of projects) {
      const next = changeStatus(names, name);
      expect(next.includes(name)).toBe(!names.includes(name));
      expect(visibleProjects('Shipped', changeStatus(next, name))).toEqual(shipped);
    }
  }
});
