"""French integration translations and default catalog."""
import json
from custom_components.freezer_inventory import default_catalog
from custom_components.freezer_inventory.const import DEFAULT_FREEZER_NAMES, LANGUAGES
from .test_german import COMPONENT, _keys


def test_french_is_complete():
    assert "fr" in LANGUAGES
    assert DEFAULT_FREEZER_NAMES["fr"] == "Congélateur"
    en = json.loads((COMPONENT / "translations/en.json").read_text("utf-8"))
    fr = json.loads((COMPONENT / "translations/fr.json").read_text("utf-8"))
    assert _keys(en) == _keys(fr)
    assert set(fr["selector"]["language"]["options"]) == set(LANGUAGES)
    for catalog in (default_catalog.default_categories, default_catalog.default_products):
        assert {v["id"] for v in catalog("fr")} == {v["id"] for v in catalog("en")}
    assert default_catalog.default_products("fr")[0]["name"] == "Blanc de poulet"
