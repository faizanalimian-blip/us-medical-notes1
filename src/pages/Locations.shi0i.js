import wixData from 'wix-data';
import wixLocation from 'wix-location';

$w.onReady(async function () {

  // --- States section ---
  const statesResult = await wixData.query("LocationPages")
    .eq("type", "State")
    .limit(100)
    .find();

  $w("#statesRepeater").data = statesResult.items.map(item => ({
    _id: item._id,
    name: item.title,
    pageLink: item["link-location-pages-title"]
  }));

  $w("#statesRepeater").onItemReady(($item, itemData) => {
    $item("#stateNameText").text = itemData.name;

    $item("#itemBox").onClick(() => {
      if (itemData.pageLink) {
        wixLocation.to(itemData.pageLink);
      }
    });
  });

  // --- Cities section ---
  const citiesResult = await wixData.query("LocationPages")
    .eq("type", "City")
    .limit(100)
    .find();

  $w("#citiesRepeater").data = citiesResult.items.map(item => ({
    _id: item._id,
    name: item.title,
    pageLink: item["link-copy-of-location-pages-title"]
  }));

  $w("#citiesRepeater").onItemReady(($item, itemData) => {
    $item("#cityNameText").text = itemData.name;

    $item("#cityItemBox").onClick(() => {
      if (itemData.pageLink) {
        wixLocation.to(itemData.pageLink);
      }
    });
  });

});