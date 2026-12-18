# PICTOS 2.11.0

Versión del 18 de diciembre de 2026.

## Editor vectorial

- Con varias capas seleccionadas, las acciones se aplican a todas: estilos, limpiar estilos en línea, quitar color propio, duplicar, subir, bajar, desagrupar y eliminar.
- Nueva opción «Sin definir» para el relleno y cada parte del trazo: quita la clase sin poner `fill-none` ni `stroke-none`.
- Al elegir un estilo se quitan en el mismo paso los estilos en línea y los colores propios de la forma, que siempre ganan a las clases. Un deshacer revierte las dos cosas.
- El árbol de capas muestra un solo círculo por elemento con todos sus estilos combinados: relleno, color, grosor y tipo de trazo.
- La paleta de estilos es más amplia, con muestras más grandes y sin barra de desplazamiento innecesaria.
- Las formas muestran su nuevo color en cuanto se aplica la clase. Antes, las reglas de color de la miniatura de la fila se imponían en el lienzo hasta guardar.

## Bitmaps

- Un bitmap se puede descargar, editar en otro programa y reimportar. La imagen debe tener el mismo tamaño en píxeles; se guarda en el formato original y deja desactualizado lo que se había hecho desde el bitmap anterior.
- La descarga usa la extensión real del archivo (`.jpg` o `.png`).

## Vista enfocada

- El paso Producir ofrece los mismos botones que la fila: Solo trazar, descargar y eliminar el bitmap, y lo que se envió al modelo de imagen.

## Librerías del espacio de trabajo

- Las copias de librerías de ejemplo que ya no vienen con la app (ICAP, Transporte, Simplex, Señalética Color, Pictos Color, Pictos ISO, Pictos Trámites, Tangram y Realpolitik) recuperan sus bitmaps desde su versión publicada en librerias.pictos.net. Antes se abrían con las etapas en verde pero sin imagen.
- La recuperación solo agrega imágenes que faltan: nunca reemplaza un bitmap existente ni cambia textos o estados.
