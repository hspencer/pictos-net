# PICTOS 2.10.0

Versión del 16 de diciembre de 2026.

## Librerías

- Las librerías publicadas en [Librerías Pictos](https://librerias.pictos.net) se abren desde allí con «Abrir en Pictos» (`pictos.net/?lib=<dirección del JSON>`). Se crea una copia local editable; al volver a usar el enlace se reabre esa misma copia. Los cambios posteriores en el catálogo no llegan a las copias ya hechas.
- Los datos de las filas se guardan en IndexedDB en lugar de localStorage, lo que evita el error de almacenamiento lleno. Las librerías existentes se trasladan solas al abrir la aplicación.
- Una librería cuyos datos no se pueden leer ya no se abre vacía.
- En la configuración, «Contexto de uso» y «Estilo visual» comparten la segunda columna.
- La interfaz en español dice siempre «librería», y los nombres automáticos siguen el idioma de la interfaz.

## Editor SVG y vectorización

- Los estilos por librería se reemplazan por un conjunto fijo de clases atómicas, una por propiedad visual. Las clases anteriores se traducen al abrir el editor.
- Nuevas operaciones sobre nodos, zoom por ventana y una simplificación que conserva esquinas y curvas.
- El trazado elimina las franjas de suavizado y une los tonos casi iguales.

## Pipeline

- Cada pictograma conserva el texto exacto enviado al modelo de imagen.
- La marca de instrucción desactualizada se conserva al recargar.
- Los elementos editados prevalecen sobre el análisis en la instrucción de imagen.
