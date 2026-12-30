import wixSeoFrontend from 'wix-seo-frontend';

$w.onReady(function () {

  // --- FAQ accordion toggle (unchanged) ---
  // #itemBox   = the outer container of the repeater item (the whole white card)
  // #answerBox = the collapsed container holding the answer
  // #plusText  = the "+" text element
  $w("#itemBox").onClick((event) => {
    const $item = $w.at(event.context);
    const answer = $item("#answerBox");
    const icon = $item("#plusText");

    if (answer.collapsed) {
      answer.expand();
      icon.text = "×";
    } else {
      answer.collapse();
      icon.text = "+";
    }
  });

  // --- Populate Breadcrumbs + FAQs + Top Cities + SEO from CMS ---
  $w("#dynamicDataset").onReady(() => {
    const item = $w("#dynamicDataset").getCurrentItem();
    if (!item) return;

    // Breadcrumbs: Home / Locations / {item name}
    $w("#breadcrumbs1").items = [
      { label: "Home", link: "/" },
      { label: "Locations", link: "/locations" },
      { label: item.title, isCurrent: true }
    ];

    // FAQs repeater
    const faqItems = (item.faqs || []).map((faq, index) => ({
      _id: String(index),
      question: faq.question,
      answer: faq.answer
    }));

    $w("#repeater13").data = faqItems;

    $w("#repeater13").onItemReady(($item, itemData) => {
      $item("#text104").text = itemData.question;
      $item("#answerText").text = itemData.answer;
    });

    // Top Cities pills
    const cityItems = (item.topCities || []).map((city, index) => ({
      _id: String(index),
      cityName: city
    }));

    $w("#citiesRepeater").data = cityItems;

    $w("#citiesRepeater").onItemReady(($item, itemData) => {
      $item("#cityText").text = itemData.cityName;
    });

    // SEO meta title & description
    if (item.seoTitle) {
      wixSeoFrontend.setTitle(item.seoTitle);
    }
    if (item.seoDescription) {
      wixSeoFrontend.setMetaTags([
        { name: "description", content: item.seoDescription }
      ]);
    }
  });

});