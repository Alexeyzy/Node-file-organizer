# File Organizer

CLI-застосунок на Node.js для роботи з файлами.

## Можливості

- `scan` — статистика по файлах у директорії.
- `duplicates` — пошук дублікатів через SHA-256.
- `organize` — копіювання файлів по категоріях.
- `cleanup` — пошук і видалення старих файлів.

## Запуск

```bash
node file-organizer.js scan ./test-data
node file-organizer.js duplicates ./test-data
node file-organizer.js organize ./test-data --output ./organized
node file-organizer.js cleanup ./test-data --older-than 90
node file-organizer.js cleanup ./test-data --older-than 90 --confirm
```

Також можна запускати через npm:

```bash
npm run scan -- ./test-data
```

Потрібен Node.js 20+.
