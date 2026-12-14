from server.i18n import detect_lang, tr_text


def test_detect_lang_and_translations():
    assert detect_lang("tr_TR") == "tr"
    assert detect_lang("Turkish_Turkey") == "tr"
    assert detect_lang("en_US") == "en"
    assert detect_lang("de_DE") == "en"
    assert tr_text("tray_pair", "tr") == "Telefondan Bağlan (QR)"
    assert tr_text("tray_pair", "en") == "Pair Phone (QR)"
    assert tr_text("tray_ext_guide", "tr") == "Tarayıcı Eklentisi Rehberi"
    assert tr_text("tray_ext_guide", "en") == "Browser Extension Guide"
