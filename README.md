# RutinasGym — PuertoFit

Primera versión responsive de la experiencia de rutinas. Incluye vista de usuario, catálogo y editor de rutinas para instructor, con datos de demostración.

## Desarrollo

```bash
npm install
npm run dev
```

## Compilar

```bash
npm run build
```

## Hostinger

En Hostinger, crea un sitio Node.js, conecta este repositorio y configura:

- Build command: `npm install && npm run build`
- Output directory: `dist`

Para hosting compartido, compila localmente con `npm run build` y sube **el contenido de `dist/`** a `public_html`.

## Alcance de v0.1

- Catálogo de ejercicios con código, imagen, descripción y series/repeticiones por nivel.
- Asignación de ejercicios a las rutinas de usuarios.
- Vistas visuales de usuario e instructor con cambio de rol para revisar el prototipo.
- Los datos son mock/locales para demostración: este frontend no implementa autenticación real ni almacena cédulas/contraseñas. Antes de operar con usuarios reales se debe conectar a una base de datos y autenticación segura.
- No incluye la apertura de catraca ni datos de socios importados.
