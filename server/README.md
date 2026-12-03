# Server: συγχρονισμός συσκευών

Το `vault.php` μπαίνει δίπλα στο `api/app.php` της Πύλης (2epalkomotini-portal.edu.gr).

1. Ανεβάστε το `vault.php` στον φάκελο `api/`.
2. Στο `app.php`, πριν το τελικό `fail('Άγνωστη ενέργεια.' …)`, προσθέστε:
   ```php
   if ($a === 'vault' || $a === 'vault_delete') {
       $row = auth_token();
       require_once __DIR__ . '/vault.php';
       pyli_vault(db(), (int)$row['id'], $a);
       exit;
   }
   ```
3. Ο πίνακας `app_vault` φτιάχνεται μόνος του στην πρώτη κλήση.
4. Έλεγχος ορίων PHP: `post_max_size` και `upload_max_filesize` ≥ 10M.

Η Πύλη φυλάει μόνο κρυπτογραφημένα bytes· το κλειδί δεν φεύγει ποτέ από τις συσκευές.
