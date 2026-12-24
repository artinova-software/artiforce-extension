# Store listing

Texts to paste in the Chrome Web Store, Edge Add-ons and AMO dashboards. User
facing texts are French; reviewer notes are English.

## Listing (French)

- **Nom** : Artiforce, produits fournisseurs
- **Description courte** (132 caractères max) : Ajoutez des produits depuis les
  sites de vos fournisseurs et importez-les dans vos devis Artiforce.
- **Catégorie** : Productivité (outils de travail).
- **Langue** : français.

**Description détaillée**

> Constituez votre sélection de produits directement sur les sites de vos
> fournisseurs, puis importez-la dans Artiforce en un clic.
>
> Comment ça marche :
>
> 1. Sur la fiche d'un produit (Leroy Merlin, Cedeo, Point.P, Rexel,
>    Castorama, Brico Dépôt, IKEA, Legallais et plus de 130 autres sites),
>    cliquez sur « Ajouter à Artiforce ».
> 2. Le produit rejoint votre sélection : désignation, référence, photo, prix
>    relevé et date du relevé. L'icône de l'extension affiche le nombre de
>    produits.
> 3. Dans Artiforce, ouvrez la page Stock pour ajouter les produits à votre
>    Bibliothèque, ou cliquez sur « Importer la sélection » dans un devis. Vous
>    vérifiez les prix HT ou TTC et vos marges avant l'import.
>
> Vos produits restent dans votre navigateur jusqu'à leur import dans
> Artiforce. Ils expirent au bout de 7 jours. L'extension ne collecte aucune
> donnée et ne communique avec aucun serveur Artiforce.
>
> L'extension nécessite un compte Artiforce pour importer la sélection.

**Captures d'écran** (1280 × 800, dans [store-assets](store-assets)) :
`1-bouton.png`, `2-selection.png`, `3-fournisseurs.png`. La petite vignette du
Chrome Web Store est `promo-440x280.png`. La capture de « Importer la
sélection » dans un devis se fait à la main, avec un compte Artiforce.

## Single purpose

> The extension lets an Artiforce user collect products from supplier websites
> into a local selection and import that selection into Artiforce quotes and
> catalog.

## Permission justifications

| Permission                                             | Justification                                                                                                                                                                                                                |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `storage`                                              | Keeps the user's product selection and its images on the device until they import it.                                                                                                                                        |
| `unlimitedStorage`                                     | The selection holds up to 100 products with one resized photo each (a few MB), beyond the default quota.                                                                                                                     |
| `alarms`                                               | Purges products older than 7 days once an hour, even when no page is open.                                                                                                                                                   |
| Host permissions (supplier sites and their image CDNs) | The « Ajouter à Artiforce » button is injected only on the supplier sites listed in the extension; the service worker downloads the product photo from the supplier's image host without cookies. No other site is accessed. |
| Content script on `app.artiforce.fr`                   | Lets the Artiforce web app read the selection the user built (« Importer la sélection »).                                                                                                                                    |

No `tabs`, `scripting`, `activeTab`, `cookies`, `webRequest` or remote code.
The content security policy is `script-src 'self'; object-src 'self'`.

## Privacy (data usage disclosures)

- Data collected: **none**. Product data the user captures stays in
  `chrome.storage.local`; it leaves the device only when the user imports it
  into Artiforce from the Artiforce web app, which reads it in the same browser.
- No analytics, no tracking, no sale or transfer of data, no remote code.
- Firefox: `data_collection_permissions.required = ["none"]`.
- Privacy policy URL: https://www.artiforce.fr/confidentialite. The page is
  online but does not mention the extension yet: add the section below before
  the first submission.

**Section à ajouter à la politique de confidentialité**

> **Extension de navigateur Artiforce**
>
> Lorsque vous cliquez sur « Ajouter à Artiforce » sur le site d'un fournisseur,
> l'extension lit les informations du produit affiché (désignation, référence,
> prix, photo, adresse de la page) et les enregistre dans votre navigateur. Elles
> y restent 7 jours au maximum, ou jusqu'à leur suppression ou leur import.
>
> L'extension n'envoie aucune donnée à Artiforce ni à un tiers, ne suit pas
> votre navigation et n'utilise aucun outil de mesure. Elle télécharge la photo
> auprès du fournisseur, sans cookie. Les produits rejoignent votre compte
> uniquement lorsque vous les importez depuis l'application Artiforce.

## Notes to the reviewer

> The extension adds a button on product pages of the supplier sites declared
> in host permissions (about 140 French and Belgian building-trade suppliers).
> Product data is read from the page only when the user clicks the button
> (JSON-LD, microdata, meta tags, and a few site-specific selectors). Photos are
> downloaded by the background service worker from the supplier's own image
> host, with `credentials: "omit"`, and stored locally as JPEG data URLs. The
> Artiforce web app (app.artiforce.fr) reads the selection through a
> `window.postMessage` bridge restricted to its origin. Content scripts are
> shipped unminified. Test account: not needed to try the button; an Artiforce
> account is needed only for the import.
