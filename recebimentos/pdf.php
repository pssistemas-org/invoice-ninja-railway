<?php
/**
 * Gera o PDF de um relatório no servidor com o Chrome que já vem na imagem do
 * Invoice Ninja (o mesmo usado nas faturas). Assim o PDF sai igual em qualquer
 * aparelho, sem cabeçalho/rodapé do navegador e sem páginas em branco.
 *
 * POST /recebimentos/pdf   corpo JSON: { "html": "...", "filename": "..." }
 * Cabeçalho X-API-TOKEN: o mesmo token da sessão do Invoice Ninja.
 */

declare(strict_types=1);

function fail(int $code, string $msg): void
{
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['error' => $msg], JSON_UNESCAPED_UNICODE);
    exit;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    fail(405, 'Use POST.');
}

$token = $_SERVER['HTTP_X_API_TOKEN'] ?? '';
if ($token === '' || strlen($token) > 200) {
    fail(401, 'Sessão do Invoice Ninja não encontrada.');
}

$port = (int) ($_SERVER['SERVER_PORT'] ?? 8080);
$host = $_SERVER['HTTP_HOST'] ?? 'localhost';
$local = 'http://127.0.0.1:' . $port;

// 1) Confere o token com o próprio Invoice Ninja
$ch = curl_init($local . '/api/v1/ping');
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT => 15,
    CURLOPT_HTTPHEADER => [
        'X-API-TOKEN: ' . $token,
        'X-Requested-With: XMLHttpRequest',
        'Accept: application/json',
        'Host: ' . $host,
        'X-Forwarded-Proto: https',
    ],
    CURLOPT_FOLLOWLOCATION => false,
]);
curl_exec($ch);
$status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);
if ($status !== 200) {
    fail(401, 'Sessão inválida ou expirada. Entre de novo no Invoice Ninja.');
}

// 2) Lê o HTML do relatório
$raw = file_get_contents('php://input');
if ($raw === false || strlen($raw) > 30 * 1024 * 1024) {
    fail(413, 'Relatório grande demais.');
}
$body = json_decode($raw, true);
$html = is_array($body) ? (string) ($body['html'] ?? '') : '';
if ($html === '' || stripos($html, '<html') === false) {
    fail(400, 'Conteúdo do relatório ausente.');
}
$filename = preg_replace('/[^A-Za-z0-9._-]+/', '-', (string) ($body['filename'] ?? 'relatorio'));
$filename = trim($filename, '-') ?: 'relatorio';

// Fonte Inter embutida no HTML (o Chrome não carrega fonte de outra origem a partir de file://)
function local_get(string $url, string $host): ?string
{
    $ch = curl_init($url);
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 15, CURLOPT_HTTPHEADER => ['Host: ' . $host, 'X-Forwarded-Proto: https']]);
    $b = curl_exec($ch);
    $st = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    return ($b !== false && $st === 200) ? (string) $b : null;
}
function inter_css(string $local, string $host): string
{
    $cache = sys_get_temp_dir() . '/rec-inter-font.css';
    if (is_file($cache) && filesize($cache) > 1000 && filemtime($cache) > time() - 86400 * 7) {
        return (string) file_get_contents($cache);
    }
    $css = local_get($local . '/rsms/inter.css', $host);
    if ($css === null) return '';
    $out = '';
    $var = null;
    if (preg_match_all('/@font-face\s*{[^}]*}/i', $css, $m)) {
        foreach ($m[0] as $face) {
            if ($var === null && preg_match("/font-family:\s*['\"]?(Inter var|InterVariable)['\"]?/i", $face)
                && !preg_match('/font-style:\s*italic/i', $face)
                && preg_match('/url\(\s*[\'"]?([^\'")]+\.woff2[^\'")]*)[\'"]?\s*\)/i', $face, $vu)) {
                $var = $vu[1];
            }
            if (!preg_match("/font-family:\s*['\"]?Inter['\"]?\s*;/i", $face)) continue;   // só a família "Inter"
            if (preg_match('/font-style:\s*italic/i', $face)) continue;
            if (!preg_match('/font-weight:\s*(\d+)/i', $face, $w) || !in_array((int) $w[1], [400, 500, 600, 700], true)) continue;
            if (!preg_match('/url\(\s*[\'"]?([^\'")]+\.woff2[^\'")]*)[\'"]?\s*\)/i', $face, $u)) continue;
            $font = local_get($local . '/rsms/' . ltrim($u[1], './'), $host);
            if ($font === null) continue;
            $out .= "@font-face{font-family:'Inter';font-style:normal;font-weight:" . (int) $w[1] .
                ";src:url(data:font/woff2;base64," . base64_encode($font) . ") format('woff2');}\n";
        }
    }
    if ($out === '' && $var !== null) {
        $font = local_get($local . '/rsms/' . ltrim($var, './'), $host);
        if ($font !== null) {
            $out = "@font-face{font-family:'Inter';font-style:normal;font-weight:100 900;src:url(data:font/woff2;base64," . base64_encode($font) . ") format('woff2');}\n";
        }
    }
    if ($out !== '') @file_put_contents($cache, $out);
    return $out;
}
// Segurança: o HTML vem do navegador, então só aceitamos conteúdo estático e sem
// nenhuma referência externa (arquivos do servidor, rede interna, outros sites).
$html = preg_replace('#<link[^>]+/rsms/inter\.css[^>]*>#i', '<!--FONT-->', $html, 1);
$html = preg_replace('#<meta\s+(?:charset="utf-8"|name="viewport"[^>]*)\s*>#i', '', $html);
$proibido = [
    '#<\s*(script|iframe|frame|frameset|object|embed|base|link|meta|portal|applet|form|input|button|video|audio|source|track|img|image|use|foreignobject|animate|set)\b#i',
    '#\bon[a-z]+\s*=#i',                                                     // handlers de evento
    '#\b(?:src|href|xlink:href|action|formaction|poster|background|data)\s*=\s*["\']?\s*(?!\#)[^"\'\s>]#i', // qualquer link/arquivo
    '#url\(\s*["\']?\s*(?!\#)#i',                                            // url() em CSS, exceto url(#id)
    '#@import#i', '#\bfile:#i', '#\bjavascript:#i', '#expression\s*\(#i',
];
foreach ($proibido as $re) {
    if (preg_match($re, $html)) {
        fail(400, 'Conteúdo do relatório não permitido.');
    }
}
$fontCss = inter_css($local, $host);
$csp = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; font-src data:; img-src data:">';
$html = str_replace('<!--FONT-->', $fontCss !== '' ? '<style>' . $fontCss . '</style>' : '', $html);
$html = preg_replace('#<head>#i', '<head>' . $csp, $html, 1);

// 3) Chrome headless -> PDF
$chrome = null;
foreach ([getenv('SNAPPDF_CHROMIUM_PATH') ?: '', '/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'] as $c) {
    if ($c !== '' && is_executable($c)) { $chrome = $c; break; }
}
if ($chrome === null) {
    fail(500, 'Chrome não encontrado no servidor.');
}

$dir = sys_get_temp_dir() . '/rec-pdf-' . bin2hex(random_bytes(6));
@mkdir($dir, 0700, true);
$in = $dir . '/r.html';
$out = $dir . '/r.pdf';
file_put_contents($in, $html);

$cmd = [
    $chrome, '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--mute-audio',
    '--user-data-dir=' . $dir . '/profile',
    '--no-pdf-header-footer', '--print-to-pdf-no-header',
    '--virtual-time-budget=8000', '--run-all-compositor-stages-before-draw',
    // sem acesso à rede: o PDF só pode usar o que está dentro do próprio HTML
    '--host-resolver-rules=MAP * ~NOTFOUND', '--disable-background-networking', '--disable-javascript',
    '--proxy-server=127.0.0.1:9', '--proxy-bypass-list=<-loopback>',
    '--print-to-pdf=' . $out, 'file://' . $in,
];
$proc = proc_open($cmd, [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, $dir, ['HOME' => $dir]);
if (!is_resource($proc)) {
    fail(500, 'Não foi possível iniciar o Chrome.');
}
fclose($pipes[0]);
stream_set_blocking($pipes[1], false);
stream_set_blocking($pipes[2], false);
$err = '';
$start = time();
while (true) {
    $st = proc_get_status($proc);
    $err .= (string) stream_get_contents($pipes[2]);
    stream_get_contents($pipes[1]);
    if (!$st['running']) break;
    if (time() - $start > 90) { proc_terminate($proc, 9); break; }
    usleep(100000);
}
fclose($pipes[1]); fclose($pipes[2]);
proc_close($proc);

$cleanup = function () use ($dir): void {
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::CHILD_FIRST);
    foreach ($it as $f) { $f->isDir() ? @rmdir($f->getPathname()) : @unlink($f->getPathname()); }
    @rmdir($dir);
};

if (!is_file($out) || filesize($out) < 500) {
    $cleanup();
    error_log('[recebimentos/pdf] chrome falhou: ' . substr($err, -2000));
    fail(500, 'Falha ao gerar o PDF no servidor.');
}

header('Content-Type: application/pdf');
header('Content-Disposition: attachment; filename="' . $filename . '.pdf"');
header('Content-Length: ' . filesize($out));
header('Cache-Control: no-store');
readfile($out);
$cleanup();
