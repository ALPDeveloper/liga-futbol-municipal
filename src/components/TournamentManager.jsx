import { useRef, useState } from "react";
import { FOOTBALL_FORMATS, RULE_NUMBERS, footballRules, getCompetitionRules, normalizeCompetitionRules, competitionRuleSummary } from "../lib/competitionRules.js";
import "./TournamentManager.css";
import { PreviousPlayersPicker } from "./PreviousPlayersPicker.jsx";

const numericLabels = {
  minPlayers: "Mínimo para jugar", periodMinutes: "Minutos por tiempo (2 tiempos)", halftimeMinutes: "Descanso (minutos)",
  ballSize: "Número de balón", winPoints: "Puntos por victoria", drawPoints: "Puntos por empate", lossPoints: "Puntos por derrota",
  forfeitPoints: "Puntos por default", forfeitGoalsFor: "Goles a favor por default", forfeitGoalsAgainst: "Goles en contra por default",
  yellowSuspensionLimit: "Amarillas para suspensión", defaultRedSuspensionMatches: "Partidos de sanción por roja",
  minimumPlayoffAppearances: "Participaciones mínimas para finales", restartSeconds: "Segundos para reanudar (0: sin límite)", restartDistance: "Distancia en reanudaciones (metros)"
};
const tieOptions = [["extra_time_penalties", "Tiempo extra y penales"], ["penalties", "Penales directos"], ["higher_seed", "Mejor posición en la tabla"], ["away_goals_higher_seed", "Gol visitante / mejor posición"], ["away_goals_penalties", "Gol visitante / penales"]];
const selectRules = {
  playoffQualifiers: ["Equipos que clasifican a finales", [0, 2, 4, 8, 16, 32].map((value) => [value, value ? `${value} equipos` : "Sin finales"])],
  withdrawalPolicy: ["Baja de un equipo", [["award_walkover", "Asignar default al rival"], ["manual", "Resolver manualmente"]]],
  substitutions: ["Sustituciones", [["unlimited", "Ilimitadas"], ["limited", "Limitadas (detallar en notas)"]]],
  reentry: ["Reingreso de jugadores", [["yes", "Permitido"], ["no", "No permitido"]]],
  offside: ["Fuera de lugar", [["yes", "Se aplica"], ["no", "No se aplica"]]],
  throwIn: ["Saque de banda", [["hands", "Con las manos"], ["feet", "Con el pie"]]],
  playoffTieBreaker: ["Desempate en eliminatorias", tieOptions], playoffFinalTieBreaker: ["Desempate en la final", tieOptions]
};

function RuleFields({ rules, setRules, format }) {
  return <details className="tm-rules">
    <summary>Personalizar reglamento <span>Duración, puntos y disciplina</span></summary>
    <p>Base editable para este torneo. Los puntos, la disciplina y los desempates se usan en los cálculos; duración y reglas de cancha orientan la operación arbitral. Detalla en notas los acuerdos de la liga.</p>
    <div className="tm-grid">
      {Object.entries(numericLabels).map(([key, label]) => <label key={key}>{label}<input type="number" required min={RULE_NUMBERS[key][0]} max={key === "minPlayers" && format === "football7" ? 7 : RULE_NUMBERS[key][1]} step={key === "restartDistance" ? "0.01" : "1"} value={rules[key] ?? ""} onChange={(event) => setRules({ ...rules, [key]: event.target.value })} /></label>)}
      {Object.entries(selectRules).map(([key, [label, options]]) => <label key={key}>{label}<select value={rules[key]} onChange={(event) => setRules({ ...rules, [key]: event.target.value })}>{options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>)}
    </div>
    <label>Acuerdos y reglas adicionales<textarea maxLength={4000} rows={4} value={rules.notes || ""} onChange={(event) => setRules({ ...rules, notes: event.target.value })} placeholder="Ej. límite de plantilla, faltas acumuladas, shootouts, sustituciones y sanciones especiales." /></label>
    <small>Referencia para la base de fútbol 7: <a href="https://fmf7.com/reglamento/" target="_blank" rel="noreferrer">FMF7</a>. Las variantes locales se acuerdan antes del torneo.</small>
  </details>;
}

function TournamentEditor({ league, competition, onSave, onNotice }) {
  const isNew = !competition;
  const [mode, setMode] = useState("empty");
  const [sourceId, setSourceId] = useState("");
  const [selected, setSelected] = useState([]);
  const [copyPlayers, setCopyPlayers] = useState(false);
  const [search, setSearch] = useState("");
  const [format, setFormat] = useState(competition?.footballFormat || "football11");
  const initialRules = () => ({ ...footballRules(format), ...normalizeCompetitionRules(isNew ? league.rules : getCompetitionRules(league, competition.id), { format }) });
  const [rules, setRules] = useState(initialRules);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const operationId = useRef(null);
  const sourceTeams = (league.teams || []).filter((team) => team.competitionId === sourceId);
  const visibleTeams = sourceTeams.filter((team) => team.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  const hasMatches = competition && league.matches?.some((match) => match.competitionId === competition.id);

  function chooseSource(id) {
    setSourceId(id); setSelected([]); setSearch(""); operationId.current = null;
    const source = league.competitions.find((item) => item.id === id);
    if (source) {
      const sourceFormat = source.footballFormat || "football11";
      setFormat(sourceFormat);
      setRules({ ...footballRules(sourceFormat), ...normalizeCompetitionRules(getCompetitionRules(league, id), { format: sourceFormat }) });
    }
  }
  function chooseFormat(value) {
    setFormat(value);
    // Changing sport starts from its field rules, retaining league discipline.
    const base = footballRules(value);
    for (const key of ["playoffQualifiers", "withdrawalPolicy", "winPoints", "drawPoints", "lossPoints", "forfeitPoints", "forfeitGoalsFor", "forfeitGoalsAgainst", "yellowSuspensionLimit", "defaultRedSuspensionMatches", "minimumPlayoffAppearances", "playoffTieBreaker", "playoffFinalTieBreaker", "notes"]) base[key] = rules[key];
    setRules(base);
  }
  async function submit(event) {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    setError(""); setSaving(true);
    try {
      if (isNew && mode === "copy" && (!sourceId || !selected.length)) throw new Error("Selecciona un torneo y al menos un equipo.");
      const payload = { ...fields, footballFormat: format, rules: normalizeCompetitionRules(rules, { strict: true, format }), makeCurrent: fields.makeCurrent === "on" };
      if (isNew) {
        operationId.current ||= `competition-${crypto.randomUUID()}`;
        Object.assign(payload, { id: operationId.current, sourceCompetitionId: mode === "copy" ? sourceId : "", teamIds: mode === "copy" ? selected : [], copyPlayers: mode === "copy" && copyPlayers });
      }
      await onSave(payload);
      onNotice(isNew ? `Torneo creado. ${mode === "copy" ? `${selected.length} equipos copiados${copyPlayers ? " con sus jugadores activos" : " sin plantillas"}. Revisa las inscripciones antes de jugar.` : "Ya puedes registrar equipos y jugadores."}` : "Torneo y reglamento guardados.");
      if (isNew) { form.reset(); setMode("empty"); setCopyPlayers(false); setSourceId(""); setSelected([]); setFormat("football11"); setRules({ ...footballRules(), ...normalizeCompetitionRules(league.rules) }); operationId.current = null; }
    } catch (err) { setError(err.message || "No se pudo guardar. Intenta nuevamente."); }
    finally { setSaving(false); }
  }
  return <form className="tm-editor" onSubmit={submit}>
    <fieldset disabled={saving}>
      {isNew && <>
        <h3>Prepara tu siguiente torneo</h3>
        <div className="tm-choices" role="group" aria-label="Forma de iniciar">
          {[ ["empty", "Empezar de cero", "Equipos y plantillas vacíos"], ["copy", "Copiar un torneo", "Elige equipos y revisa sus altas"] ].map(([value, title, text]) => <button key={value} type="button" aria-pressed={mode === value} className={mode === value ? "selected" : ""} onClick={() => { setMode(value); operationId.current = null; }}><strong>{title}</strong><span>{text}</span></button>)}
        </div>
        {mode === "copy" && <div className="tm-copy">
          <label>Torneo de origen<select required value={sourceId} onChange={(event) => chooseSource(event.target.value)}><option value="">Selecciona un torneo</option>{league.competitions.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.season}</option>)}</select></label>
          {sourceId && <>
            <div className="tm-team-tools"><label>Buscar equipo<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Nombre del equipo" /></label><button type="button" onClick={() => setSelected(sourceTeams.slice(0, 128).map((team) => team.id))}>Seleccionar todos</button><button type="button" onClick={() => setSelected([])}>Limpiar</button></div>
            <div className="tm-team-list">{visibleTeams.map((team) => <label key={team.id}><input type="checkbox" checked={selected.includes(team.id)} disabled={!selected.includes(team.id) && selected.length >= 128} onChange={(event) => setSelected(event.target.checked ? [...selected, team.id] : selected.filter((id) => id !== team.id))} /><span>{team.name}{team.status !== "active" && <small>Se inscribirá como activo</small>}</span></label>)}{!visibleTeams.length && <p>No hay equipos que mostrar.</p>}</div>
            <label className="tm-check"><input type="checkbox" checked={copyPlayers} onChange={(event) => setCopyPlayers(event.target.checked)} />Copiar también los jugadores activos de estos equipos</label>
            <p><strong>{selected.length} equipos seleccionados</strong> · Se copian sus datos y el reglamento. {copyPlayers ? "Cada jugador tendrá una inscripción nueva; después puedes cambiarlo de equipo en Partidos y datos. No se trasladan sanciones ni participaciones; revisa castigos pendientes antes de jugar." : "Las plantillas comienzan vacías; puedes reutilizar jugadores después."} No se copian resultados, actas ni accesos de delegados. El historial permanece en el torneo original. Se reutilizan los escudos alojados; los escudos antiguos incrustados deben cargarse de nuevo.</p>
          </>}
        </div>}
      </>}
      <div className="tm-grid">
        <label>Nombre del torneo<input name="name" required maxLength={120} defaultValue={competition?.name || ""} placeholder="Ej. Apertura Fútbol 7" /></label>
        <label>Temporada<input name="season" required maxLength={80} defaultValue={competition?.season || league.season} /></label>
        <label>Modalidad<select value={format} disabled={Boolean(hasMatches)} onChange={(event) => chooseFormat(event.target.value)}>{Object.entries(FOOTBALL_FORMATS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>{hasMatches && <small>La modalidad se conserva porque ya hay partidos.</small>}</label>
        <label>Tipo o categoría<input name="type" required maxLength={40} defaultValue={competition?.type || "liga"} placeholder="Liga, copa, veteranos…" /></label>
        <label>Inicio<input name="startsAt" type="date" defaultValue={competition?.startsAt || ""} /></label>
        <label>Fin<input name="endsAt" type="date" defaultValue={competition?.endsAt || ""} /></label>
        <label>Estado<select name="status" defaultValue={competition?.status || "hidden"}><option value="hidden">Oculto mientras lo preparo</option><option value="active">Publicado</option><option value="archived">Histórico archivado</option></select></label>
        <label>Jornada activa<input name="activeRound" type="number" min={1} max={999} defaultValue={competition?.activeRound || ""} placeholder="Automática" /></label>
      </div>
      <div className="tm-rule-summary"><strong>{FOOTBALL_FORMATS[format]}</strong><span>{format === "football7" ? 7 : 11} jugadores · 2 × {rules.periodMinutes} min · mínimo {rules.minPlayers}</span></div>
      <RuleFields rules={rules} setRules={setRules} format={format} />
      {hasMatches && <p className="tm-help">Cambiar puntos o disciplina puede recalcular las tablas y sanciones de este torneo.</p>}
      <label className="tm-check"><input type="checkbox" name="makeCurrent" defaultChecked={competition ? league.currentCompetitionId === competition.id : false} />Usar como torneo principal (si no está archivado)</label>
      {error && <p className="auth-error" role="alert">{error}</p>}
      <button className="primary tm-submit" type="submit">{saving ? "Guardando…" : isNew ? "Crear torneo" : "Guardar torneo y reglas"}</button>
    </fieldset>
  </form>;
}

function TournamentCard({ league, competition, onSave, onNotice, onRegisterPlayers }) {
  const [opened, setOpened] = useState(false);
  return <details className="tm-card" onToggle={(event) => setOpened(event.currentTarget.open)}>
    <summary><span><strong>{competition.name}</strong><small>{competition.season} · {FOOTBALL_FORMATS[competition.footballFormat || "football11"]} · {competition.status === "hidden" ? "Oculto" : competition.status === "archived" ? "Histórico" : "Publicado"}</small></span><span>{league.currentCompetitionId === competition.id ? "Principal" : "Editar"}</span></summary>
    {opened && <><p className="tm-help">{competitionRuleSummary(league, competition.id)}</p><TournamentEditor league={league} competition={competition} onSave={onSave} onNotice={onNotice} />{competition.status !== "archived" && <PreviousPlayersPicker league={league} competition={competition} onRegisterPlayers={onRegisterPlayers} />}</>}
  </details>;
}

export function TournamentManager({ league, onAddCompetition, onUpdateCompetition, onRegisterPlayers }) {
  const [notice, setNotice] = useState("");
  const active = league.competitions.filter((item) => item.status !== "archived");
  const archived = league.competitions.filter((item) => item.status === "archived");
  const card = (competition) => <TournamentCard key={competition.id} league={league} competition={competition} onSave={(payload) => onUpdateCompetition(competition.id, payload)} onNotice={setNotice} onRegisterPlayers={onRegisterPlayers} />;
  return <section className="panel admin-data-panel config-admin-panel tm-panel">
    <header><span className="eyebrow">Temporadas</span><h2>Torneos de la liga</h2><p>Prepara una nueva edición, elige la modalidad y adapta su reglamento.</p></header>
    {notice && <p role="status" className="auth-ok">{notice}</p>}
    <TournamentEditor league={league} onSave={onAddCompetition} onNotice={setNotice} />
    <h3>Torneos operativos ({active.length})</h3>{active.map(card)}
    {!!archived.length && <details className="tm-archive"><summary>Historial ({archived.length})</summary>{archived.map(card)}</details>}
  </section>;
}
