-- Los niveles de 2026 se guardaron con un máximo que no contaba las acciones, y
-- por eso casi todos salían altos. Se borran para que se calculen de nuevo; son
-- un dato derivado: partidos, eventos, asistencia y jugadores no se tocan.
DELETE FROM "insignias_niveles" WHERE "temporada" = 2026;
