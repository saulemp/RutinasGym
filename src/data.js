import catalog from '../api/data/seed-exercises.json';

// The local preview uses the same complete catalog and codes as the Oracle import.
export const exercises = catalog.map(({ code, name, image, description, muscle, setsReps }) => ({
  code,
  name,
  image,
  description,
  muscle: muscle || 'Otros',
  levels: {
    Basico: setsReps || '3 x 10',
    Avanzado: setsReps || '3 x 10',
    Experto: setsReps || '3 x 10'
  }
}));

export const initialMembers = [
  { id:'u1', name:'María Fernanda', document:'4.281.***', level:'Basico', plan:'Fuerza · Tren superior', days:['Lunes','Miércoles','Viernes'], exercises:['1','3','5','10'] },
  { id:'u2', name:'Andrés Pereira', document:'3.904.***', level:'Avanzado', plan:'Acondicionamiento', days:['Martes','Jueves','Sábado'], exercises:['2','4','6','9'] }
];
