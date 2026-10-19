import { getHigherSeedResolutionError, PLAYOFF_TIE_BREAKER_OPTIONS } from "../lib/playoffs.js";

export default function PlayoffTableResolution({ context, match, selected, onChange }) {
  if (!context) return null;
  const error = getHigherSeedResolutionError(match, context);
  const winnerName = context.higherSeedTeamId === match.homeTeamId ? match.homeTeamName : match.awayTeamName;
  const ruleLabel = PLAYOFF_TIE_BREAKER_OPTIONS.find((option) => option.value === context.tieBreaker)?.label;
  return (
    <div className="playoff-table-resolution">
      <label>
        Definicion del empate
        <select value={selected ? "higher_seed" : "rules"} onChange={(event) => onChange(event.target.value === "higher_seed")}>
          <option value="rules">Segun reglamento: {ruleLabel}</option>
          <option value="higher_seed" disabled={!context.isDecisive || !context.previousFinished || !context.higherSeedTeamId}>Mejor posicion en tabla</option>
        </select>
      </label>
      <p>{match.homeTeamName}: {context.homePosition ? `#${context.homePosition}` : "sin posicion"} · {match.awayTeamName}: {context.awayPosition ? `#${context.awayPosition}` : "sin posicion"}</p>
      {selected && <p role="status">{error || `Avanza ${winnerName} por mejor posicion en tabla. Se conserva el marcador${context.hasPreviousLeg ? " global" : ""} empatado.`}</p>}
      {!selected && <p>El criterio elegido en el acta aplica solo a este cruce. En ida y vuelta se resuelve al empatar el global.</p>}
      {!context.isDecisive && <p>La definicion por tabla se captura en juego unico o en la vuelta.</p>}
      {context.isDecisive && !context.previousFinished && <p>Primero captura el resultado de ida.</p>}
    </div>
  );
}
