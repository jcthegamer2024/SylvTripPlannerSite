export function stationKey(name) {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function fastestRoute(routes, origin, destination, interchangeMinutes = 0) {
  const graph = new Map();
  function connect(from, to, route, minutes) {
    if (!graph.has(from)) graph.set(from, []);
    graph.get(from).push({ from, to, route, minutes });
  }

  for (const route of routes) {
    for (let i = 1; i < route.stops.length; i++) {
      const minutes = route.stops[i].minutes;
      if (minutes === undefined) continue;
      const from = stationKey(route.stops[i - 1].name);
      const to = stationKey(route.stops[i].name);
      connect(from, to, route, minutes);
      if (route.bidirectional) connect(to, from, route, minutes);
    }
  }

  // The arrival service determines the cost of changing to the next service.
  const compare = (a, b) => a.minutes - b.minutes || a.changes - b.changes;
  const start = { station: origin, line: null, hasRidden: false, minutes: 0, changes: 0 };
  const queue = [start];
  const best = new Map();
  while (queue.length) {
    queue.sort(compare);
    const current = queue.shift();
    if (current.key && best.get(current.key) !== current) continue;
    if (current.station === destination) {
      const segments = [];
      for (let step = current; step.edge; step = step.previous) {
        segments.push({ ...step.edge, interchangeMinutes: step.interchangeMinutes });
      }
      return { minutes: current.minutes, changes: current.changes, segments: segments.reverse() };
    }
    for (const edge of graph.get(current.station) ?? []) {
      const walking = edge.route.mode === 'Walk';
      const line = walking ? null : edge.route.id;
      const hasRidden = current.hasRidden || !walking;
      const change = !walking && current.hasRidden && current.line !== line;
      const walk = change && current.line !== null ? interchangeMinutes : 0;
      const key = JSON.stringify([edge.to, line, hasRidden]);
      const candidate = {
        key, edge, previous: current, station: edge.to, line, hasRidden, interchangeMinutes: walk,
        minutes: current.minutes + edge.minutes + walk,
        changes: current.changes + Number(change),
      };
      if (best.has(key) && compare(candidate, best.get(key)) >= 0) continue;
      best.set(key, candidate);
      queue.push(candidate);
    }
  }
  return null;
}
