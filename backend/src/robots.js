// Minimal robots.txt support: the group for our user agent (or "*"), with
// Allow/Disallow and longest-match precedence, "*" wildcards and "$" anchors.
export const USER_AGENT_TOKEN = 'tourscout';

export function parseRobots(text) {
  const groups = []; // { agents: [], rules: [{ allow, pattern }] }
  let current = null;
  let lastWasAgent = false;
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const field = m[1].toLowerCase();
    const value = m[2].trim();
    if (field === 'user-agent') {
      if (!current || !lastWasAgent) groups.push((current = { agents: [], rules: [] }));
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if (field === 'allow' || field === 'disallow') {
      lastWasAgent = false;
      if (!current) continue;
      if (field === 'disallow' && value === '') continue; // "Disallow:" = allow all
      current.rules.push({ allow: field === 'allow', pattern: value });
    } else {
      lastWasAgent = false;
    }
  }
  return groups;
}

export function isAllowed(robotsText, path, agent = USER_AGENT_TOKEN) {
  const groups = parseRobots(robotsText);
  const mine = groups.filter((g) => g.agents.some((a) => a !== '*' && agent.toLowerCase().includes(a)));
  const applicable = mine.length ? mine : groups.filter((g) => g.agents.includes('*'));
  let best = null;
  for (const rule of applicable.flatMap((g) => g.rules)) {
    if (!matches(rule.pattern, path)) continue;
    const len = rule.pattern.length;
    // Longest pattern wins; on a tie, Allow wins.
    if (!best || len > best.len || (len === best.len && rule.allow)) best = { len, allow: rule.allow };
  }
  return best ? best.allow : true;
}

function matches(pattern, path) {
  const anchored = pattern.endsWith('$');
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const re = body.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(`^${re}${anchored ? '$' : ''}`).test(path);
}
