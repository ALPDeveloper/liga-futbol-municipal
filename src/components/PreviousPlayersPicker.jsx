import { useMemo, useState } from "react";
import { normalizePlayerNameForMatch } from "../lib/playerValidation.js";

export function PreviousPlayersPicker({ league, competition, onRegisterPlayers }) {
  const [sourceId, setSourceId] = useState("");
  const [sourceTeamId, setSourceTeamId] = useState("");
  const [teamId, setTeamId] = useState("");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState([]);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const teams = league.teams.filter((team) => team.competitionId === competition.id && team.status === "active");
  const teamNames = useMemo(() => new Map(league.teams.map((team) => [team.id, team.name])), [league.teams]);
  const existing = useMemo(() => new Set(league.players.filter((player) => player.competitionId === competition.id).map((player) => normalizePlayerNameForMatch(player.name))), [league.players, competition.id]);
  const candidates = useMemo(() => league.players.filter((player) => player.competitionId === sourceId && (!sourceTeamId || player.teamId === sourceTeamId) && normalizePlayerNameForMatch(player.name).includes(normalizePlayerNameForMatch(query))), [league.players, sourceId, sourceTeamId, query]);
  const visible = candidates.slice(0, 100);
  async function submit(event) {
    event.preventDefault();
    if (saving || !selected.length || !teamId) return;
    setSaving(true); setError(""); setNotice("");
    try {
      const result = await onRegisterPlayers(competition.id, selected.map((playerId) => ({ playerId, teamId })));
      setNotice(`${result.players.length} inscripciones listas en ${teamNames.get(teamId)}. Revisa números y datos en Partidos y datos.`);
      setSelected([]);
    } catch (err) { setError(err.message || "No se pudieron inscribir los jugadores."); }
    finally { setSaving(false); }
  }
  return <details className="tm-rules tm-reuse">
    <summary>Reutilizar jugadores de otro torneo</summary>
    <form className="tm-editor" onSubmit={submit}>
      <fieldset disabled={saving}>
        <p>Elige jugadores anteriores e inscríbelos en el equipo actual. Se conservan los registros de origen. Si ya están inscritos aquí, cambia su equipo desde Partidos y datos.</p>
        <div className="tm-grid">
          <label>Torneo de origen de jugadores<select required value={sourceId} onChange={(event) => { setSourceId(event.target.value); setSourceTeamId(""); setSelected([]); }}><option value="">Selecciona un torneo</option>{league.competitions.filter((item) => item.id !== competition.id).map((item) => <option key={item.id} value={item.id}>{item.name} · {item.season}</option>)}</select></label>
          <label>Equipo de destino<select required value={teamId} onChange={(event) => setTeamId(event.target.value)}><option value="">Selecciona un equipo</option>{teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}</select></label>
          <label>Equipo de origen<select value={sourceTeamId} onChange={(event) => { setSourceTeamId(event.target.value); setSelected([]); }}><option value="">Todos los equipos</option>{league.teams.filter((team) => team.competitionId === sourceId).map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}</select></label>
          <label>Buscar jugador anterior<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Nombre y apellidos" /></label>
        </div>
        {sourceId && <>
          <div className="tm-team-tools"><button type="button" onClick={() => setSelected(visible.filter((player) => !existing.has(normalizePlayerNameForMatch(player.name))).map((player) => player.id))}>Seleccionar visibles</button><button type="button" onClick={() => setSelected([])}>Limpiar selección</button></div>
          <div className="tm-team-list">{visible.map((player) => {
            const registered = existing.has(normalizePlayerNameForMatch(player.name));
            return <label key={player.id}><input type="checkbox" checked={selected.includes(player.id)} disabled={registered || (!selected.includes(player.id) && selected.length >= 128)} onChange={(event) => setSelected(event.target.checked ? [...selected, player.id] : selected.filter((id) => id !== player.id))} /><span>{player.name}<small>{teamNames.get(player.teamId)} · #{player.number || 0}{registered ? " · Ya inscrito en este torneo" : player.status !== "active" ? " · Registro histórico" : ""}</small></span></label>;
          })}{!visible.length && <p>No se encontraron jugadores.</p>}</div>
          {candidates.length > 100 && <p>Mostrando 100 de {candidates.length}. Filtra por nombre o equipo para encontrar al resto.</p>}
        </>}
        <p>Se reutilizan nombre, número, posición y fotos alojadas autorizadas. No se trasladan estadísticas, sanciones ni participaciones: revisa castigos pendientes antes de jugar.</p>
        <button type="submit" className="primary tm-submit" disabled={!selected.length || !teamId || !onRegisterPlayers}>{saving ? "Inscribiendo…" : `Inscribir jugadores (${selected.length})`}</button>
        {notice && <p className="auth-ok" role="status">{notice}</p>}
        {error && <p className="auth-error" role="alert">{error}</p>}
      </fieldset>
    </form>
  </details>;
}
