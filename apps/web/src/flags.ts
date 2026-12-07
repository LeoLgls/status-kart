// Flag de la pause et de la reprise (contrat v0.2). VITE_PAUSE=1 l'active ; sans lui, le front reste
// celui d'avant. On l'allume d'abord contre les mocks, puis contre le vrai back une fois fusionné.
export const pauseEnabled = () => import.meta.env.VITE_PAUSE === '1';
