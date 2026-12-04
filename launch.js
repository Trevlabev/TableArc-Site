const status = document.getElementById('release-status');
const signal = document.getElementById('signal');
const detail = document.getElementById('build-detail');
const links = [document.getElementById('launch'), document.getElementById('console-launch')];
async function check() {
  try {
    const response = await fetch('./runtime/release.json', {cache:'no-store'});
    if (!response.ok) throw Error('No verified release');
    const release = await response.json();
    if (release.status !== 'ready' || release.gatewayProtocol !== 1 || release.entry !== './runtime/index.html' || typeof release.version !== 'string' || !/^[a-f0-9]{40}$/.test(release.commit)) throw Error('No verified release');
    const [entry, gateway] = await Promise.all([fetch(release.entry,{method:'HEAD',cache:'no-store'}),fetch('/api/health',{cache:'no-store'})]);
    const health = gateway.ok ? await gateway.json() : null;
    if (!entry.ok || !entry.headers.get('Content-Type')?.includes('text/html') || health?.status !== 'ready' || health.protocol !== release.gatewayProtocol) throw Error('Release or gateway unavailable');
    status.textContent = 'The browser edition is available. Connect your provider inside the application.';
    signal.textContent = 'Release available';
    detail.textContent = 'Version '+release.version+' · '+release.commit.slice(0,7);
    for (const link of links) {link.href=release.entry; link.removeAttribute('aria-disabled'); link.textContent='Launch TableArc Lite';}
  } catch {
    signal.textContent = 'Integration in progress';
    status.textContent = 'The web launchpad is ready. The shared TableArc runtime and secure API gateway have not yet been released together.';
  }
}
check();