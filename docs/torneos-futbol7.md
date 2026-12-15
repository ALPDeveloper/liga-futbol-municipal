# Torneos nuevos y fútbol 7

## Operación

En el panel de administración de la liga, abre **Configuración → Torneos**.

1. Elige **Empezar de cero** para crear un torneo sin equipos ni jugadores, o **Copiar un torneo** para seleccionar los equipos de una edición anterior (hasta 128).
2. Captura nombre, temporada, categoría y fechas. Selecciona **Fútbol 11** o **Fútbol 7**.
3. Abre **Personalizar reglamento** y revisa duración, puntos, disciplina, clasificación y desempates. Las eliminatorias y la final pueden tener criterios distintos, incluida mejor posición en la tabla y penales directos.
4. Mantén el torneo oculto mientras lo preparas. Publícalo y márcalo como principal cuando esté listo.
5. Al copiar, activa **Copiar también los jugadores activos de estos equipos** si quieres replicar las plantillas. Si no, comienzan vacías.
6. Para inscribir jugadores después, abre la tarjeta del torneo destino y **Reutilizar jugadores de otro torneo**. Selecciona torneo/equipo de origen, busca nombres, elige equipo destino e inscribe la selección. Se muestran hasta 100 resultados; filtra para encontrar al resto. Cada operación admite hasta 128 jugadores.
7. Para cambiar de equipo a alguien que ya está inscrito en la nueva edición, edita su registro de esa edición desde **Partidos y datos**. No modifiques su inscripción del torneo anterior. Confirma las plantillas y los accesos de delegados antes de programar partidos.

La copia conserva datos de los equipos seleccionados y el reglamento de origen cuando se mantiene la modalidad. Crea nuevos identificadores para equipos y, opcionalmente, sus jugadores activos (hasta 2048 por copia). Sin esa opción las plantillas quedan vacías. No copia partidos, resultados, actas ni accesos. El torneo anterior conserva su historial. Se reutilizan los enlaces de escudos alojados; los escudos antiguos incrustados en base64 deben cargarse nuevamente para evitar duplicar archivos grandes en la base.

Un jugador puede inscribirse nuevamente en otro torneo de la misma liga, incluso en otro equipo. La detección de nombres repetidos se aplica al torneo destino, tanto en administración como en altas arbitrales y de delegados. Dentro del mismo torneo, un nombre ya inscrito requiere revisar/editar el registro existente; no se resuelve automáticamente si dos personas son homónimas.

La reinscripción reutiliza nombre, número, posición y enlaces de fotos previamente autorizadas. No duplica imágenes incrustadas ni traslada estadísticas, participaciones o sanciones. Revisa los castigos pendientes antes de autorizar la participación en la nueva edición; los enlaces disciplinarios entre registros se gestionan con las herramientas existentes de la liga.

Cada torneo conserva sus propias reglas. Los torneos anteriores sin reglamento específico mantienen los valores de la liga. Cambiar puntos o disciplina de un torneo con partidos puede recalcular tablas y sanciones; la interfaz lo advierte. No se permite cambiar la modalidad si ya existen partidos.

## Base de fútbol 7

La base editable usa siete jugadores incluyendo portero, mínimo cinco, dos tiempos de 25 minutos, descanso de cinco minutos, cambios ilimitados con reingreso, sin fuera de lugar, balón número cinco, saque de banda con las manos y reanudaciones de cinco segundos a cinco metros. Es un punto de partida para categoría adulta; cada organizador debe ajustar las variantes de su competencia.

Referencia: [Reglamento de la Federación Mexicana de Fútbol 7](https://fmf7.com/reglamento/). Las sanciones, puntuación y clasificación también toman los valores configurados por la liga. Los acuerdos adicionales se escriben en las notas; no se interpreta automáticamente texto libre como reglas de cálculo.

Puntos, defaults, disciplina, requisitos de participación y desempates se integran en los cálculos. La duración configura el valor inicial del reloj arbitral. Las reglas de cancha se muestran como guía en la captura de acta del administrador y del árbitro y en el reglamento público. No sustituyen el criterio del árbitro ni automatizan infracciones de cancha.

## Persistencia y seguridad

- API específica: `POST /api/leagues/:leagueId/competitions` y `PATCH /api/leagues/:leagueId/competitions/:competitionId`.
- Alta de equipos: `POST /api/leagues/:leagueId/teams`. Requiere permiso de equipos, valida el torneo de destino y guarda una sola fila con reintentos idempotentes. La pantalla confirma el alta después de recibir la respuesta del servidor y bloquea envíos simultáneos.
- Inscripción reutilizada: `POST /api/leagues/:leagueId/competitions/:competitionId/players/import`. Requiere permiso de jugadores; también se exige ese permiso al copiar plantillas. Valida origen en la misma liga, destino en otro torneo operativo y equipos activos. La inscripción usa un identificador estable por origen/destino para soportar reintentos sin duplicados.
- Requiere sesión, acceso a la liga y permiso de configuración. Valida pertenencia del torneo y equipos, fechas, formatos, límites y una lista permitida de reglas.
- Crea el torneo y sus equipos dentro de una sola transacción. PostgreSQL bloquea la fila de la liga durante esa operación y limita el tiempo de cada consulta a diez segundos.
- Un identificador de operación y una huella del contenido permiten reintentar sin duplicar torneos. Reutilizar la operación con otro contenido produce un conflicto.
- La respuesta contiene solamente el torneo y los equipos creados; el cliente integra ese resultado sin volver a descargar o guardar todo el estado.
- La migración de arranque añade `football_format`, `rules_json`, `source_competition_id` y `creation_key` a `competitions`, y el índice `idx_teams_competition_setup(league_id, competition_id)` a `teams`, además de `idx_players_competition_setup(league_id, competition_id)` en `players`. Es aditiva e idempotente en SQLite y PostgreSQL.
- El esquema PostgreSQL crea `users` antes de las tablas que la referencian, permitiendo inicializar una base nueva.

La optimización corresponde a este flujo. Otras operaciones existentes todavía usan el almacén completo de la aplicación; este cambio no constituye una optimización global de todos los módulos.

La importación general distingue las participaciones recibidas de las preservadas: restaura solamente los jugadores de actas omitidas, evitando claves duplicadas y respetando las plantillas editadas. La regresión se verifica en PostgreSQL con dos importaciones consecutivas, preservación de actas omitidas y eliminación de participantes de un acta recibida.

## Validación

- `npm test`: incluye creación vacía/copia, permisos, validaciones, reintentos concurrentes, conservación del historial, reversión por fallo, reglas por torneo, actas, migración SQLite e importación/exportación, además de las pruebas existentes. Incluye copia opcional de plantillas, reinscripción en otro equipo, duplicados por torneo y reversión completa si falla el alta de jugadores.
- `npm run check:deployment`: compilación y verificaciones de configuración y seguridad de publicación.
- `scripts/competition-postgres-smoke-test.js`: prueba opcional del SQL real en PostgreSQL mediante PGlite, sin conectar a producción. Comprueba esquema nuevo, migración repetida, creación/copia/edición, fechas, reintentos, reversión, importación/exportación e índice. Requiere instalar `@electric-sql/pglite` fuera del proyecto y proporcionar `PGLITE_MODULE_PATH` a su archivo `dist/index.js`.
- Verificación en navegador del flujo administrador → API → persistencia → reglamento público, con torneo vacío, copia selectiva y reglas personalizadas. Se comprobó ausencia de desbordamiento horizontal en anchos de 320, 375, 391, 768 y 1280 píxeles.

PGlite valida PostgreSQL en un motor local de una conexión; no representa una prueba de carga ni de concurrencia de la infraestructura de producción. La compilación mantiene avisos sobre el tamaño de paquetes existentes de administración y estilos.

Para publicar esta entrega, seguir el flujo de despliegue de LIGATEC: respaldo privado verificado, versión identificable en Git, despliegue en Render y comprobación posterior en el entorno real. Las pruebas automatizadas usan bases temporales y no modifican producción.
