# PDF Studio — 11 outils

PDF Studio utilise PyMuPDF pour les opérations sur les PDF et LibreOffice pour les conversions Word.

## Publication gratuite sur Render

Le fichier `render.yaml` définit un service web Docker en plan Free à Francfort, avec `/api/health` comme route de vérification. Render construit l’image depuis le `Dockerfile` à la racine du dépôt. Le navigateur suffit pour utiliser les onze outils.

Les requêtes sont limitées à 35 Mo au total, formulaire compris. L’aperçu affiche jusqu’à 100 pages. La réorganisation visuelle est disponible pour les PDF de 100 pages au maximum. Les lots Word acceptent jusqu’à 50 fichiers selon leur taille et leur complexité.

Le service traite les fichiers à distance. Les conversions Word utilisent un dossier temporaire supprimé à la fin de la conversion. Un PDF modifié peut perdre la validité de sa signature numérique. Le service est public par défaut. La variable `PDF_STUDIO_PASSWORD` active une protection facultative avec l’identifiant `pdfstudio`.

Après une modification de `site/app.js`, `site/styles.css` ou `site/index.template`, exécutez `python reconstruire_interface.py` pour reconstruire `site/index.html`.
