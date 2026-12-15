(() => {
    function redirect() {
        document.documentElement.classList.add('settings-audit-redirect');
        const home = new URL('setting.html#audit',location.href);
        try { if (window.parent !== window && window.parent.location.origin === location.origin) { return; } }
        catch (_) {}
        location.replace(home.href);
    }
    if (window.parent === window || new URLSearchParams(location.search).get('workspace') !== 'settings') return redirect();
    try {
        const parentUrl = new URL(window.parent.location.href);
        const ownUrl = new URL(location.href);
        const root = new URL('.',ownUrl).pathname;
        if (parentUrl.origin !== ownUrl.origin || !['setting','setting.html'].some(name=>parentUrl.pathname===root+name)
            || !window.parent.document.documentElement.hasAttribute('data-settings-google-ready')) return redirect();
        document.documentElement.classList.add('settings-embedded-view','settings-embedded-audit');
        const reportActivity = () => window.parent.dispatchEvent(new window.parent.Event('settings:activity'));
        for (const event of ['pointerdown','keydown']) window.addEventListener(event,reportActivity,{passive:true});
    } catch (_) { redirect(); }
})();
