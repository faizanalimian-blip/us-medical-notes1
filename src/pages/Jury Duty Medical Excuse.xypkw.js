// The jury duty service was retired (Nov 2026): jury excusal is a court matter
// and US Medical Notes doesn't issue jury letters. The page's search traffic is
// kept by sending visitors to the informational guide, which a 301 in the
// URL Redirect Manager (/jurydutymedicalexcuse -> the guide) will take over once
// this page is deleted in the editor. Until then this client-side redirect and
// the page's canonical tag point Google and visitors at the guide.
import wixLocation from 'wix-location';

$w.onReady(function () {
    wixLocation.to('/post/jury-duty-medical-excuse');
});
