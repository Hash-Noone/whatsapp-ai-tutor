import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const levelNames = [
  'Novice', 'Amateur', 'Senior', 'Enthusiast', 'Professional', 'Expert', 'Leader', 'Veteran',
  'Master', 'Ultimate', 'Sapphire', 'Emerald', 'Ruby', 'Diamond', 'Black Diamond',
];
export const levels = levelNames.map((name, index) => ({ name, xp: 25 * index * (index + 1) }));

const goals = [
  { key: 'questions', target: 1, label: 'Ask 1 question', xp: 10 },
  { key: 'quizzes', target: 1, label: 'Finish 1 quiz', xp: 15 },
  { key: 'perfect', target: 1, label: 'Score 3/3 on a quiz', xp: 20 },
  { key: 'lessons', target: 1, label: 'Finish 1 lesson', xp: 15 },
  { key: 'answers', target: 3, label: 'Answer 3 quiz questions', xp: 10 },
];

const actions = {
  question: { xp: 3, counters: ['questions'] },
  lesson: { xp: 12, counters: ['lessons'] },
  answer: { xp: 2, counters: ['answers'] },
  correct: { xp: 5, counters: ['answers'] },
  quiz: { xp: 10, counters: ['quizzes'] },
  perfect: { xp: 10, counters: ['quizzes', 'perfect'] },
};
const dayMs = 86_400_000;
const currentLevel = (xp) => levels.findLastIndex((level) => xp >= level.xp);

export function createProgress({ path, timeZone = 'Africa/Lagos', now = () => new Date() } = {}) {
  const dates = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' });
  let saved = {};
  if (path) {
    try {
      saved = JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  const users = new Map(Object.entries(saved).filter(([, user]) => user.xp > 0));

  function persist() {
    if (!path) return;
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const temporary = path + '.tmp';
    writeFileSync(temporary, JSON.stringify(Object.fromEntries([...users].filter(([, user]) => user.xp > 0))), { mode: 0o600 });
    renameSync(temporary, path);
  }

  function today() {
    const parts = Object.fromEntries(dates.formatToParts(now()).map(({ type, value }) => [type, Number(value)]));
    return Date.UTC(parts.year, parts.month - 1, parts.day) / dayMs;
  }

  function dailyGoals(day) {
    const offset = day % goals.length;
    return [0, 1, 2].map((index) => goals[(offset + index) % goals.length]);
  }

  function record(id, events = []) {
    const day = today();
    const previous = users.get(id);
    const user = previous ? { ...previous, counts: { ...previous.counts } } : { xp: 0, streak: 0, day: null, counts: {} };
    const previousLevel = currentLevel(user.xp);
    let gain = 0;
    const details = [];
    if (user.day !== day) {
      const continuing = user.day === day - 1;
      user.streak = continuing ? user.streak + 1 : 1;
      user.day = day;
      user.counts = {};
      if (continuing) {
        gain += 5;
        details.push(user.streak + '-day streak +5 XP');
      }
    } else if (!events.length) {
      return '';
    }

    const activeGoals = dailyGoals(day);
    for (const event of events) {
      const { xp, counters } = actions[event];
      gain += xp;
      for (const key of counters) {
        const count = (user.counts[key] ?? 0) + 1;
        user.counts[key] = count;
        const goal = activeGoals.find((item) => item.key === key && item.target === count);
        if (goal) {
          gain += goal.xp;
          details.push('Daily task complete: ' + goal.label + ' +' + goal.xp + ' XP');
        }
      }
    }
    user.xp += gain;
    users.set(id, user);
    try {
      if (user.xp > 0) persist();
    } catch (error) {
      if (previous) users.set(id, previous);
      else users.delete(id);
      throw error;
    }
    const level = currentLevel(user.xp);
    return [
      gain ? '*+' + gain + ' XP*' : '',
      ...details,
      level > previousLevel ? '*Level up: ' + levels[level].name + '!*' : '',
    ].filter(Boolean).join('\n');
  }

  function snapshot(id) {
    const day = today();
    const user = users.get(id) ?? { xp: 0, streak: 0, counts: {}, day: null };
    const level = currentLevel(user.xp);
    const next = levels[level + 1];
    return {
      xp: user.xp, level: level + 1, rank: levels[level].name,
      levelXp: levels[level].xp, nextLevelXp: next?.xp ?? null,
      nextRank: next?.name ?? null,
      streak: user.day === day || user.day === day - 1 ? user.streak : 0,
      date: new Date(day * dayMs).toISOString().slice(0, 10),
      timeZone, levels,
      tasks: dailyGoals(day).map((goal) => ({ ...goal,
        count: Math.min(user.day === day ? user.counts[goal.key] ?? 0 : 0, goal.target),
      })),
    };
  }

  return {
    record,
    snapshot,
    profile(id) {
      const { xp, streak, level, rank, nextRank, nextLevelXp } = snapshot(id);
      return [
        '*Your profile*', 'Level ' + level + '/' + levels.length + ' · ' + rank,
        xp + ' total XP', nextRank ? (nextLevelXp - xp) + ' XP to ' + nextRank : 'Top level reached',
        'Daily streak: ' + streak + (streak === 1 ? ' day' : ' days'),
      ].join('\n');
    },
    daily(id) {
      return ['*Daily tasks*', ...snapshot(id).tasks.map(({ count, target, label, xp }) =>
        (count === target ? '✓ ' : '• ') + label + ' (' + count + '/' + target + ') · +' + xp + ' XP'
      ), 'Tasks reset at midnight (' + timeZone + ').'].join('\n');
    },
    reset(id) {
      const user = users.get(id);
      if (!users.delete(id)) return;
      try {
        if (user.xp > 0) persist();
      } catch (error) {
        users.set(id, user);
        throw error;
      }
    },
  };
}
