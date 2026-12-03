# Server: συγχρονισμός συσκευών

Το `vault.php` μπαίνει δίπλα στο `api/app.php` της Πύλης (2epalkomotini-portal.edu.gr).

1. Ανεβάστε το `vault.php` στον φάκελο `api/`.
2. Στο `app.php`, στο σημείο όπου διαλέγεται η ενέργεια (`?a=…`) **μετά** τον έλεγχο του `X-Pyli-Token`, προσθέστε:
   ```php
   case 'vault':
   case 'vault_delete':
       require_once __DIR__ . '/vault.php';
       pyli_vault($pdo, (int)$user['id'], $a);
       exit;
   ```
   (`$pdo`, `$user`, `$a` όπως λέγονται στο app.php.)
3. Ο πίνακας `app_vault` φτιάχνεται μόνος του στην πρώτη κλήση.
4. Έλεγχος ορίων PHP: `post_max_size` και `upload_max_filesize` ≥ 10M.

Η Πύλη φυλάει μόνο κρυπτογραφημένα bytes· το κλειδί δεν φεύγει ποτέ από τις συσκευές.
