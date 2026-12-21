import { mountForecast } from './forecast-ui.js?v=20261221_rep_display';
const host = document.getElementById(`forecastAdminPanel`);
let loaded = false;
export function resetForecast() { loaded=false; host?.replaceChildren(); }
export async function mount({masterMode=false}={}) {
    if (!host || loaded) return;
    loaded = true;
    try { await mountForecast(host, { mode: `admin`, masterMode }); }
    catch (error) { host.textContent = `تعذر فتح إدارة التوقعات: ${error.message}`; loaded = false; }
}
document.querySelector(`[data-target="forecastAdminPanel"]`)?.addEventListener(`click`, () => mount());
if (!document.body.hasAttribute("data-settings-workspace") && location.hash === "#forecast") { document.querySelector(`[data-target="forecastAdminPanel"]`)?.click(); mount(); }
