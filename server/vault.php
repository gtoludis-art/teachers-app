<?php
/**
 * Θυρίδα συγχρονισμού συσκευών (teachers-app) — για το api/app.php της Πύλης.
 *
 * Κρατά ανά εκπαιδευτικό ΕΝΑ πακέτο, κρυπτογραφημένο στη συσκευή του (AES-256-GCM).
 * Ο server δεν έχει ποτέ το κλειδί και δεν μπορεί να διαβάσει τίποτα· απλώς το φυλάει
 * και κρατά αριθμό έκδοσης (rev) ώστε δύο συσκευές να μη σβήνουν η μία τις αλλαγές της άλλης.
 *
 * Χρήση μέσα στο app.php, ΜΕΤΑ τον έλεγχο του X-Pyli-Token (όπου είναι γνωστός ο χρήστης):
 *
 *   case 'vault':
 *   case 'vault_delete':
 *       require_once __DIR__ . '/vault.php';
 *       pyli_vault($pdo, (int)$user['id'], $a);   // $pdo, $user, $a: όπως λέγονται στο app.php
 *       exit;
 *
 * Ενέργειες:
 *   GET  ?a=vault         → { rev, data|null, updated_at, device }
 *   POST ?a=vault         { base_rev, data, device } → { rev }   ή 409 { error:'conflict', rev }
 *   POST ?a=vault_delete  → { ok:true }
 */

const PYLI_VAULT_MAX = 8 * 1024 * 1024;   // 8 MB ανά εκπαιδευτικό (κείμενο base64)

function pyli_vault_out(int $status, array $body): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($body, JSON_UNESCAPED_UNICODE);
}

function pyli_vault(PDO $db, int $userId, string $action): void {
    $db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $db->exec("CREATE TABLE IF NOT EXISTS app_vault (
        user_id    INT UNSIGNED NOT NULL PRIMARY KEY,
        rev        INT UNSIGNED NOT NULL,
        data       MEDIUMTEXT   NOT NULL,
        device     VARCHAR(100) NOT NULL DEFAULT '',
        updated_at DATETIME     NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

    if ($action === 'vault_delete') {
        if ($method !== 'POST') { pyli_vault_out(405, ['error' => 'method', 'message' => 'Μόνο POST.']); return; }
        $db->prepare('DELETE FROM app_vault WHERE user_id = ?')->execute([$userId]);
        pyli_vault_out(200, ['ok' => true]);
        return;
    }

    if ($method === 'GET') {
        $st = $db->prepare('SELECT rev, data, device, updated_at FROM app_vault WHERE user_id = ?');
        $st->execute([$userId]);
        $r = $st->fetch(PDO::FETCH_ASSOC);
        pyli_vault_out(200, $r
            ? ['rev' => (int)$r['rev'], 'data' => $r['data'], 'device' => $r['device'], 'updated_at' => $r['updated_at']]
            : ['rev' => 0, 'data' => null, 'device' => '', 'updated_at' => null]);
        return;
    }

    if ($method !== 'POST') { pyli_vault_out(405, ['error' => 'method', 'message' => 'Μη αποδεκτή μέθοδος.']); return; }

    $raw = file_get_contents('php://input');
    if (strlen($raw) > PYLI_VAULT_MAX + 4096) { pyli_vault_out(413, ['error' => 'too_large', 'message' => 'Τα δεδομένα ξεπερνούν το όριο συγχρονισμού (8 MB).']); return; }
    $in = json_decode($raw, true);
    $base = isset($in['base_rev']) ? (int)$in['base_rev'] : -1;
    $data = $in['data'] ?? null;
    $device = mb_substr((string)($in['device'] ?? ''), 0, 100);

    // δεχόμαστε μόνο κρυπτογραφημένο πακέτο της εφαρμογής (όχι αυθαίρετο περιεχόμενο)
    $pkg = is_string($data) ? json_decode($data, true) : null;
    if ($base < 0 || !is_array($pkg) || ($pkg['app'] ?? '') !== 'teachers-app' || empty($pkg['ct']) || empty($pkg['iv'])) {
        pyli_vault_out(400, ['error' => 'bad_request', 'message' => 'Μη έγκυρο πακέτο συγχρονισμού.']);
        return;
    }

    $now = date('Y-m-d H:i:s');
    try {
        if ($base === 0) {
            $st = $db->prepare('INSERT INTO app_vault (user_id, rev, data, device, updated_at) VALUES (?, 1, ?, ?, ?)');
            $st->execute([$userId, $data, $device, $now]);
            pyli_vault_out(200, ['rev' => 1]);
            return;
        }
        $st = $db->prepare('UPDATE app_vault SET rev = rev + 1, data = ?, device = ?, updated_at = ? WHERE user_id = ? AND rev = ?');
        $st->execute([$data, $device, $now, $userId, $base]);
        if ($st->rowCount() === 1) { pyli_vault_out(200, ['rev' => $base + 1]); return; }
    } catch (PDOException $e) {
        if ($e->getCode() !== '23000') throw $e;   // 23000 = υπάρχει ήδη (άλλη συσκευή πρόλαβε)
    }
    // σύγκρουση: η συσκευή πρέπει πρώτα να πάρει την τρέχουσα έκδοση
    $st = $db->prepare('SELECT rev FROM app_vault WHERE user_id = ?');
    $st->execute([$userId]);
    pyli_vault_out(409, ['error' => 'conflict', 'rev' => (int)$st->fetchColumn(), 'message' => 'Υπάρχει νεότερη έκδοση από άλλη συσκευή.']);
}
