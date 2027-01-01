# Localize a cart in Blood

Run `bash integrations/i18n/test.sh` from a checkout with npm dependencies installed, Blood 0.0.30, Git and Perl. The test switches languages, adds a book and checks singular and plural labels and EUR totals while preserving the quantity. It also builds the app as a WebAssembly module for the Blood Native host.

The script fetches [blood-i18n v1.3.1](https://github.com/FernandoX7/blood-i18n/tree/v1.3.1), verifies the commit and adapts two decimal methods in a temporary copy. Blood 0.0.30 takes rounding options in `round_dp` and parses bytes with `Decimal.parse`. The framework and its generated projects acquire no new dependency.

Use the locale from expo-localization to choose the initial language in a device app. This example uses a button so the same test runs on every machine.
