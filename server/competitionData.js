import crypto from "node:crypto";
import { normalizePlayerNameForMatch } from "../src/lib/playerValidation.js";
import { db } from "./database.js";
import { postgresPool } from "./postgresDatabase.js";
import { FOOTBALL_FORMATS, footballRules, normalizeCompetitionRules } from "../src/lib/competitionRules.js";

const isPostgres = process.env.DATABASE_PROVIDER === "postgres";
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const sql = (text, values = []) => ({ text, values });
const dateText = (value) => value instanceof Date ? value.toISOString().slice(0, 10) : value || "";
export function competitionFromRow(row) {
  return {
    id: row.id, name: row.name, type: row.type, season: row.season, status: row.status,
    activeRound: row.active_round || "", startsAt: dateText(row.starts_at), endsAt: dateText(row.ends_at),
    footballFormat: row.football_format || "football11", rules: JSON.parse(row.rules_json || "{}"),
    sourceCompetitionId: row.source_competition_id || "", creationKey: row.creation_key || ""
  };
}
function teamFromRow(row) {
  return { id: row.id, competitionId: row.competition_id, name: row.name, coach: row.coach || "",
    assistantCoach: row.assistant_coach || "", address: row.address || "", colors: row.colors || "",
    logoUrl: row.logo_url || "", status: row.status || "active", withdrawnRound: null, withdrawnReason: null };
}
function shortText(value, label, max = 120) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) fail(`${label}: escribe entre 1 y ${max} caracteres.`);
  return value.trim().toUpperCase();
}
function validDate(value) {
  if (!value) return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) fail("Fecha inválida.");
  return value;
}
function validatePayload(payload, creating) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) fail("Datos de torneo inválidos.");
  const footballFormat = payload.footballFormat || "football11";
  if (!Object.hasOwn(FOOTBALL_FORMATS, footballFormat)) fail("Modalidad de fútbol inválida.");
  const status = payload.status || "hidden";
  if (!["active", "hidden", "archived"].includes(status)) fail("Estado inválido.");
  const startsAt = validDate(payload.startsAt), endsAt = validDate(payload.endsAt);
  if (startsAt && endsAt && startsAt > endsAt) fail("El fin debe ser posterior al inicio.");
  const activeRound = payload.activeRound ? Number(payload.activeRound) : null;
  if (activeRound !== null && (!Number.isInteger(activeRound) || activeRound < 1 || activeRound > 999)) fail("Jornada inválida.");
  if (payload.makeCurrent !== undefined && typeof payload.makeCurrent !== "boolean") fail("Selección de torneo principal inválida.");
  const sourceCompetitionId = creating ? payload.sourceCompetitionId || "" : "";
  if (typeof sourceCompetitionId !== "string" || sourceCompetitionId.length > 150) fail("Torneo de origen inválido.");
  const teamIds = creating ? payload.teamIds || [] : [];
  if (!Array.isArray(teamIds) || teamIds.length > 128 || teamIds.some((id) => typeof id !== "string" || id.length > 150) || new Set(teamIds).size !== teamIds.length) fail("Selecciona hasta 128 equipos diferentes.");
  if (!sourceCompetitionId && teamIds.length) fail("Selecciona el torneo de origen.");
  if (sourceCompetitionId && !teamIds.length) fail("Selecciona al menos un equipo para copiar.");
  if (creating && (typeof payload.id !== "string" || !/^competition-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.id))) fail("Identificador de operación inválido.");
  if (payload.copyPlayers !== undefined && typeof payload.copyPlayers !== "boolean") fail("Selección de plantillas inválida.");
  if (payload.copyPlayers && !sourceCompetitionId) fail("Selecciona equipos de origen para copiar plantillas.");
  return { copyPlayers: payload.copyPlayers === true, id: payload.id, name: shortText(payload.name, "Nombre"), type: shortText(payload.type || "liga", "Tipo", 40).toLowerCase(),
    season: shortText(payload.season, "Temporada", 80), status, activeRound, startsAt, endsAt, footballFormat,
    rules: normalizeCompetitionRules(payload.rules || {}, { strict: true, format: footballFormat }),
    sourceCompetitionId, teamIds: [...teamIds].sort(), makeCurrent: payload.makeCurrent === true };
}

// One query plan is executed synchronously inside SQLite's transaction and
// asynchronously on one Postgres connection. No network work holds a SQLite lock.
function* writePlan(leagueId, competitionId, data, creationKey) {
  const [league] = yield sql(`SELECT id, status, current_competition_id FROM leagues WHERE id = $1${isPostgres ? " FOR UPDATE" : ""}`, [leagueId]);
  if (!league || league.status !== "active") fail("Liga no encontrada o suspendida.", 404);
  const [existing] = yield sql("SELECT * FROM competitions WHERE id = $1", [competitionId]);
  const creating = Boolean(creationKey);
  if (existing && existing.league_id !== leagueId) fail("Torneo no disponible.", 404);
  if (creating && existing) {
    if (existing.creation_key !== creationKey) fail("Esta operación ya se usó con otros datos. Recarga antes de crear otro torneo.", 409);
    const teams = yield sql("SELECT * FROM teams WHERE league_id = $1 AND competition_id = $2", [leagueId, competitionId]);
    const players = yield sql("SELECT * FROM players WHERE league_id=$1 AND competition_id=$2", [leagueId, competitionId]);
    return { players: players.map(playerFromRow), competition: competitionFromRow(existing), teams: teams.map(teamFromRow), currentCompetitionId: league.current_competition_id, replayed: true };
  }
  if (!creating && !existing) fail("Torneo no encontrado.", 404);
  if (!creating && data.footballFormat !== (existing.football_format || "football11")) {
    const matches = yield sql("SELECT id FROM matches WHERE league_id = $1 AND competition_id = $2 LIMIT 1", [leagueId, competitionId]);
    if (matches.length) fail("La modalidad ya tiene partidos. Crea otro torneo para cambiarla.", 409);
  }
  let copiedTeams = [];
  let sourceRules = {};
  if (creating && data.sourceCompetitionId) {
    const source = yield sql("SELECT * FROM competitions WHERE league_id = $1 AND id = $2", [leagueId, data.sourceCompetitionId]);
    if (!source.length) fail("El torneo de origen no pertenece a esta liga.");
    if ((source[0].football_format || "football11") === data.footballFormat) sourceRules = normalizeCompetitionRules(JSON.parse(source[0].rules_json || "{}"), { format: data.footballFormat });
    copiedTeams = yield sql(`SELECT id, name, coach, assistant_coach, address, colors,
      CASE WHEN logo_url LIKE 'data:%' THEN '' ELSE logo_url END AS logo_url
      FROM teams WHERE league_id = $1 AND competition_id = $2 AND id IN (${data.teamIds.map((_, index) => `$${index + 3}`).join(",")})`, [leagueId, data.sourceCompetitionId, ...data.teamIds]);
    if (copiedTeams.length !== data.teamIds.length) fail("Algún equipo ya no pertenece al torneo de origen. Revisa tu selección.");
  }
  // Snapshot league discipline defaults on creation. Subsequent league edits
  // must not change the rules of a tournament already created.
  const [leagueRules] = yield sql("SELECT * FROM league_rules WHERE league_id = $1", [leagueId]);
  const inherited = {};
  for (const key of ["playoffQualifiers", "withdrawalPolicy", "forfeitPoints", "forfeitGoalsFor", "forfeitGoalsAgainst", "yellowSuspensionLimit", "defaultRedSuspensionMatches", "minimumPlayoffAppearances", "playoffTieBreaker", "playoffFinalTieBreaker", "notes"]) {
    const column = key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
    if (leagueRules?.[column] != null) inherited[key] = leagueRules[column];
  }
  const rules = { ...footballRules(data.footballFormat), ...inherited, ...sourceRules, ...(!creating ? JSON.parse(existing.rules_json || "{}") : {}), ...data.rules };
  const values = [data.name, data.type, data.season, data.status, data.activeRound, data.startsAt, data.endsAt, data.footballFormat, JSON.stringify(rules)];
  let row;
  if (creating) {
    [row] = yield sql("INSERT INTO competitions (name, type, season, status, active_round, starts_at, ends_at, football_format, rules_json, id, league_id, source_competition_id, creation_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *", [...values, competitionId, leagueId, data.sourceCompetitionId || null, creationKey]);
  } else {
    [row] = yield sql("UPDATE competitions SET name=$1, type=$2, season=$3, status=$4, active_round=$5, starts_at=$6, ends_at=$7, football_format=$8, rules_json=$9 WHERE id=$10 AND league_id=$11 RETURNING *", [...values, competitionId, leagueId]);
  }
  let teams = [];
  const teamMapping = new Map();
  if (copiedTeams.length) {
    const parameters = [];
    const tuples = copiedTeams.map((team) => {
      // Reuse hosted image references; never multiply legacy base64 blobs.
      const logoUrl = /^https?:\/\//i.test(team.logo_url || "") || /^\/(?!\/)/.test(team.logo_url || "") ? team.logo_url : "";
      const targetTeamId = `team-${crypto.randomUUID()}`;
      teamMapping.set(team.id, targetTeamId);
      const values = [targetTeamId, leagueId, competitionId, team.name, team.coach || "", team.assistant_coach || "", team.address || "", team.colors || "", logoUrl, "active"];
      const offset = parameters.length;
      parameters.push(...values);
      return `(${values.map((_, index) => `$${offset + index + 1}`).join(",")})`;
    });
    teams = yield sql(`INSERT INTO teams (id,league_id,competition_id,name,coach,assistant_coach,address,colors,logo_url,status) VALUES ${tuples.join(",")} RETURNING *`, parameters);
  }
  let players = [];
  if (data.copyPlayers && copiedTeams.length) {
    const sourcePlayers = yield sql(`SELECT id, team_id FROM players WHERE league_id=$1 AND competition_id=$2 AND status='active' AND team_id IN (${data.teamIds.map((_, i) => `$${i + 3}`).join(",")}) LIMIT 2049`, [leagueId, data.sourceCompetitionId, ...data.teamIds]);
    if (sourcePlayers.length > 2048) fail("Copia hasta 2048 jugadores por torneo; usa inscripciones por equipo para plantillas mayores.");
    for (let i = 0; i < sourcePlayers.length; i += 128) {
      players.push(...yield* importPlayersPlan(leagueId, competitionId, sourcePlayers.slice(i, i + 128).map((player) => ({ playerId: player.id, teamId: teamMapping.get(player.team_id) })), false));
    }
  }
  let currentId = league.current_competition_id;
  if (data.makeCurrent && data.status !== "archived") currentId = competitionId;
  else if (!currentId || (currentId === competitionId && data.status === "archived")) {
    const candidates = yield sql("SELECT id FROM competitions WHERE league_id=$1 AND status <> 'archived' ORDER BY id LIMIT 1", [leagueId]);
    currentId = candidates[0]?.id || competitionId;
  }
  if (currentId !== league.current_competition_id) yield sql("UPDATE leagues SET current_competition_id=$1 WHERE id=$2 RETURNING id", [currentId, leagueId]);
  return { players, competition: competitionFromRow(row), teams: teams.map(teamFromRow), currentCompetitionId: currentId, replayed: false };
}

export async function saveCompetitionData({ leagueId, competitionId, payload }) {
  const creating = !competitionId;
  let data;
  try { data = validatePayload(payload, creating); } catch (error) { if (!error.status) error.status = 400; throw error; }
  const creationKey = creating ? crypto.createHash("sha256").update(JSON.stringify(data)).digest("hex") : "";
  const plan = writePlan(leagueId, competitionId || data.id, data, creationKey);
  return executePlan(plan);
}

async function executePlan(plan) {
  if (!isPostgres) return db.transaction(() => {
    let step = plan.next();
    while (!step.done) {
      const statement = db.prepare(step.value.text.replace(/\$\d+/g, "?"));
      step = plan.next(statement.all(...step.value.values));
    }
    return step.value;
  }).immediate();
  const client = await postgresPool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL statement_timeout = '10s'");
    let step = plan.next();
    while (!step.done) step = plan.next((await client.query(step.value.text, step.value.values)).rows);
    await client.query("COMMIT");
    return step.value;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

function playerFromRow(row) {
  return { id: row.id, teamId: row.team_id, competitionId: row.competition_id, name: row.name,
    number: row.number || 0, position: row.position || "JUGADOR", photoUrl: row.photo_url || "",
    photoAuthorized: Boolean(row.photo_authorized), status: row.status };
}

function* importPlayersPlan(leagueId, competitionId, assignments, lock = true) {
  if (lock) {
    const [league] = yield sql(`SELECT id FROM leagues WHERE id=$1 AND status='active'${isPostgres ? " FOR UPDATE" : ""}`, [leagueId]);
    if (!league) fail("Liga no encontrada o suspendida.", 404);
  }
  const [competition] = yield sql("SELECT id, status FROM competitions WHERE id=$1 AND league_id=$2", [competitionId, leagueId]);
  if (!competition || competition.status === "archived") fail("Selecciona un torneo operativo de esta liga.", 400);
  const teams = yield sql("SELECT id, status FROM teams WHERE league_id=$1 AND competition_id=$2", [leagueId, competitionId]);
  const activeTeams = new Set(teams.filter((team) => team.status === "active").map((team) => team.id));
  if (assignments.some((item) => !activeTeams.has(item.teamId))) fail("El equipo destino debe estar activo y pertenecer al torneo.");
  const sourcePlayers = yield sql(`SELECT id, competition_id, name, number, position, photo_authorized,
    CASE WHEN photo_url LIKE 'data:%' THEN '' ELSE photo_url END AS photo_url
    FROM players WHERE league_id=$1 AND id IN (${assignments.map((_, i) => `$${i + 2}`).join(",")})`, [leagueId, ...assignments.map((item) => item.playerId)]);
  if (sourcePlayers.length !== assignments.length || sourcePlayers.some((player) => !player.competition_id || player.competition_id === competitionId)) fail("Selecciona jugadores de otro torneo de esta liga.");
  const existing = yield sql("SELECT id, name, team_id FROM players WHERE league_id=$1 AND competition_id=$2", [leagueId, competitionId]);
  const byId = new Map(existing.map((player) => [player.id, player]));
  const byName = new Map(existing.map((player) => [normalizePlayerNameForMatch(player.name), player]));
  const sourceById = new Map(sourcePlayers.map((player) => [player.id, player]));
  const results = [], values = [], tuples = [];
  for (const assignment of assignments) {
    const source = sourceById.get(assignment.playerId);
    const id = `player-${crypto.createHash("sha256").update(JSON.stringify([leagueId, competitionId, source.id])).digest("hex").slice(0, 32)}`;
    const name = normalizePlayerNameForMatch(source.name);
    const previous = byId.get(id);
    if (previous?.team_id === assignment.teamId) {
      const [row] = yield sql("SELECT * FROM players WHERE id=$1 AND league_id=$2", [id, leagueId]);
      results.push(playerFromRow(row));
      continue;
    }
    if (previous || byName.has(name)) fail(`${source.name} ya está inscrito en este torneo. Edita su registro para cambiarlo de equipo.`, 409);
    byName.set(name, { id, team_id: assignment.teamId });
    const photo = /^(https?:\/\/|\/(?!\/))/i.test(source.photo_url || "") && source.photo_authorized ? source.photo_url : "";
    const row = [id, leagueId, competitionId, assignment.teamId, source.name, source.number, source.position, photo, isPostgres ? Boolean(photo) : Number(Boolean(photo)), "active"];
    const offset = values.length;
    values.push(...row);
    tuples.push(`(${row.map((_, i) => `$${offset + i + 1}`).join(",")})`);
  }
  if (tuples.length) {
    const inserted = yield sql(`INSERT INTO players (id,league_id,competition_id,team_id,name,number,position,photo_url,photo_authorized,status) VALUES ${tuples.join(",")} RETURNING *`, values);
    results.push(...inserted.map(playerFromRow));
  }
  return results;
}

export async function importCompetitionPlayersData({ leagueId, competitionId, assignments }) {
  if (!Array.isArray(assignments) || !assignments.length || assignments.length > 128 || assignments.some((item) => !item || typeof item.playerId !== "string" || typeof item.teamId !== "string" || !item.playerId || !item.teamId || item.playerId.length > 150 || item.teamId.length > 150) || new Set(assignments.map((item) => item.playerId)).size !== assignments.length) fail("Selecciona entre 1 y 128 jugadores distintos y su equipo destino.");
  return { players: await executePlan(importPlayersPlan(leagueId, competitionId, assignments)) };
}

export async function createCompetitionTeamData({ leagueId, payload }) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) fail("Datos de equipo inválidos.");
  if (typeof payload.id !== "string" || !/^team-[0-9a-f-]{36}$/i.test(payload.id)) fail("Identificador de operación inválido.");
  if (typeof payload.competitionId !== "string" || !payload.competitionId || payload.competitionId.length > 150) fail("Selecciona el torneo del equipo.");
  const optional = (value, label, max) => {
    if (value == null || value === "") return "";
    if (typeof value !== "string" || value.trim().length > max) fail(`${label}: máximo ${max} caracteres.`);
    return value.trim();
  };
  const logoUrl = optional(payload.logoUrl, "Escudo", 4096);
  if (logoUrl && !/^https?:\/\//i.test(logoUrl) && !/^\/(?!\/)/.test(logoUrl)) fail("Carga el escudo antes de guardar el equipo.");
  const data = { id: payload.id, competitionId: payload.competitionId, name: shortText(payload.name, "Nombre del equipo"),
    coach: optional(payload.coach, "Entrenador", 160).toUpperCase(), assistantCoach: optional(payload.assistantCoach, "Auxiliar", 160).toUpperCase(),
    address: optional(payload.address, "Sede", 300).toUpperCase(), colors: optional(payload.colors, "Color", 80), logoUrl };
  return executePlan(createTeamPlan(leagueId, data));
}

function* createTeamPlan(leagueId, data) {
  const [league] = yield sql(`SELECT id, status FROM leagues WHERE id=$1${isPostgres ? " FOR UPDATE" : ""}`, [leagueId]);
  if (!league || league.status !== "active") fail("Liga no encontrada o suspendida.", 404);
  const [competition] = yield sql("SELECT id, status FROM competitions WHERE id=$1 AND league_id=$2", [data.competitionId, leagueId]);
  if (!competition || competition.status === "archived") fail("Selecciona un torneo operativo de esta liga.");
  const [existing] = yield sql("SELECT * FROM teams WHERE id=$1", [data.id]);
  if (existing) {
    if (existing.league_id !== leagueId) fail("Equipo no disponible.", 404);
    const team = teamFromRow(existing);
    if (Object.entries(data).some(([key, value]) => team[key] !== value)) fail("La operación ya se usó con otros datos. Revisa el equipo antes de reintentar.", 409);
    return { team, replayed: true };
  }
  const [row] = yield sql(`INSERT INTO teams (id,league_id,competition_id,name,coach,assistant_coach,address,colors,logo_url,status)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'active') RETURNING *`,
  [data.id,leagueId,data.competitionId,data.name,data.coach,data.assistantCoach,data.address,data.colors,data.logoUrl]);
  return { team: teamFromRow(row), replayed: false };
}
