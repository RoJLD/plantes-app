// The printable sheet of pot labels: one SVG label per plant of the household, drawn by the server
// (GET /api/plants/:id/label.svg), the next check first as in the collection.
import { ApiError } from './api.js';
import { esc } from './logic.js';

const note = document.getElementById('note');

async function load() {
  const res = await fetch('/api/plants', { credentials: 'same-origin' });
  if (res.status === 401) throw new ApiError(401, 'connecte-toi d’abord dans l’app');
  if (!res.ok) throw new ApiError(res.status, `erreur ${res.status}`);
  return res.json();
}

document.getElementById('print').addEventListener('click', () => window.print());

load()
  .then((plants) => {
    document.getElementById('sheet').innerHTML = plants
      .map((p) => `<figure><img src="/api/plants/${encodeURIComponent(p.id)}/label.svg" alt="Étiquette de ${esc(p.nom)}"></figure>`)
      .join('');
    note.textContent = plants.length ? `${plants.length} étiquette${plants.length > 1 ? 's' : ''}.` : 'Aucune plante pour l’instant.';
  })
  .catch((e) => {
    note.textContent = e instanceof ApiError && e.status === 0 ? 'Hors ligne : la planche demande le réseau.' : `Impossible de charger les plantes : ${e.message}`;
  });
