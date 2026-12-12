// Shared by the browser and API. These are editable starting points, not a
// claim that all football associations use the same competition regulations.
export const FOOTBALL_FORMATS = { football11: "Fútbol 11", football7: "Fútbol 7" };

export const RULE_NUMBERS = {
  playoffQualifiers: [0, 32], minPlayers: [3, 11], periodMinutes: [5, 60], halftimeMinutes: [0, 30],
  ballSize: [3, 5], winPoints: [0, 10], drawPoints: [0, 10], lossPoints: [0, 10],
  forfeitPoints: [0, 10], forfeitGoalsFor: [0, 20], forfeitGoalsAgainst: [0, 20],
  yellowSuspensionLimit: [1, 20], defaultRedSuspensionMatches: [1, 50],
  minimumPlayoffAppearances: [0, 100], restartSeconds: [0, 30], restartDistance: [1, 10]
};
export const RULE_OPTIONS = {
  withdrawalPolicy: ["award_walkover", "manual"],
  substitutions: ["unlimited", "limited"], offside: ["yes", "no"], reentry: ["yes", "no"],
  throwIn: ["hands", "feet"],
  playoffTieBreaker: ["extra_time_penalties", "penalties", "higher_seed", "away_goals_higher_seed", "away_goals_penalties"],
  playoffFinalTieBreaker: ["extra_time_penalties", "penalties", "higher_seed", "away_goals_higher_seed", "away_goals_penalties"]
};

export function footballRules(format = "football11") {
  const seven = format === "football7";
  return {
    playoffQualifiers: 8, withdrawalPolicy: "award_walkover", minPlayers: seven ? 5 : 7, periodMinutes: seven ? 25 : 45,
    halftimeMinutes: seven ? 5 : 15, ballSize: 5,
    substitutions: seven ? "unlimited" : "limited", reentry: seven ? "yes" : "no",
    offside: seven ? "no" : "yes", throwIn: "hands",
    restartSeconds: seven ? 5 : 0, restartDistance: seven ? 5 : 9.15,
    winPoints: 3, drawPoints: 1, lossPoints: 0,
    forfeitPoints: 3, forfeitGoalsFor: 3, forfeitGoalsAgainst: 0,
    yellowSuspensionLimit: 5, defaultRedSuspensionMatches: 1,
    minimumPlayoffAppearances: 0, playoffTieBreaker: "extra_time_penalties",
    playoffFinalTieBreaker: "extra_time_penalties", notes: ""
  };
}

export function normalizeCompetitionRules(value, { strict = false, format = "football11" } = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    if (strict) throw new Error("El reglamento debe ser un objeto válido.");
    return {};
  }
  const result = {};
  for (const [key, raw] of Object.entries(value)) {
    if (Object.hasOwn(RULE_NUMBERS, key)) {
      const [min, max] = RULE_NUMBERS[key];
      const number = Number(raw);
      if (!["string", "number"].includes(typeof raw) || String(raw).trim() === "" || (!Number.isFinite(number) || (key !== "restartDistance" && !Number.isInteger(number))) || number < min || number > max || (key === "playoffQualifiers" && ![0, 2, 4, 8, 16, 32].includes(number)) || (key === "minPlayers" && number > (format === "football7" ? 7 : 11))) {
        if (strict) throw new Error(`Valor fuera de rango en ${key}.`);
        continue;
      }
      result[key] = number;
    } else if (Object.hasOwn(RULE_OPTIONS, key)) {
      if (!RULE_OPTIONS[key].includes(raw)) {
        if (strict) throw new Error(`Opción inválida en ${key}.`);
        continue;
      }
      result[key] = raw;
    } else if (key === "notes") {
      if (typeof raw !== "string" || raw.length > 4000) {
        if (strict) throw new Error("Las notas del reglamento admiten hasta 4000 caracteres.");
        continue;
      }
      result.notes = raw.trim();
    } else if (strict) throw new Error(`Regla no reconocida: ${key}.`);
  }
  return result;
}

export function getCompetitionRules(league, competitionId = league?.currentCompetitionId) {
  const competition = league?.competitions?.find((item) => item.id === competitionId);
  const format = competition?.footballFormat || "football11";
  return {
    ...footballRules(format), ...(league?.leagueRules || league?.rules || {}),
    ...normalizeCompetitionRules(competition?.rules, { format }),
    playersOnField: format === "football7" ? 7 : 11
  };
}

export function competitionRuleSummary(league, competitionId) {
  const rules = getCompetitionRules(league, competitionId);
  return `${rules.playersOnField} jugadores · 2 × ${rules.periodMinutes} min · mínimo ${rules.minPlayers} · ${rules.offside === "no" ? "sin" : "con"} fuera de lugar`;
}
