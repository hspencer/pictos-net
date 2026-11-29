# PICTOS 2.9.1

29 de noviembre de 2026.

## Contexto y articulación espacial

- La composición inicial y la regeneración del prompt espacial consideran el contexto de dominio de la librería para decidir posiciones, escala, foco y conexiones.
- PRODUCIR recibe el contexto de uso, la región configurada y el análisis NLU completo, además del árbol de elementos y la composición espacial.
- Quiver deja de asumir que todo pictograma se usará en un tablero a 96 píxeles. Conserva el lienzo técnico de 512 × 512 y utiliza las condiciones de uso descritas en la librería.
- El flujo automático sigue entregando una sola composición.

## Trazabilidad

- Cuando COMPRENDER o COMPONER reparan una respuesta fuera de contrato, la evidencia registra la solicitud que produjo la respuesta aceptada, incluidas sus instrucciones de reparación. Se aplica tanto en el navegador como en los lotes del servidor.

## Verificación local

- Pruebas de regresión para contexto espacial, prompts de imagen y solicitudes aceptadas tras reparaciones.
- Antes del incremento de versión: compilación Vite correcta; 293 pruebas aprobadas, cinco omitidas y una falla por la librería eliminada `public/libraries/es/escena-descriptiva.json`.
- TypeScript conserva dos errores en `services/rowSerialization.test.ts`.
- Falta comprobar el resultado visual con generaciones reales. El análisis completo aumenta la longitud de los prompts; se mantienen los límites de longitud de los proveedores sin truncamiento silencioso.
