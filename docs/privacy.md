# Waraq privacy policy

Last updated: 7 December 2026

Waraq is an Android app for Paperless-ngx servers that you run yourself. Mohammed Hakmi makes Waraq. It is an independent app, and it is not made by or affiliated with the Paperless-ngx project.

Waraq has no server of its own. It talks to the Paperless-ngx server whose address you type in. If you choose OpenID Connect sign-in, it also talks to your identity provider. Google's document scanner is described below. Waraq adds no analytics, no ads, and no crash reporting service of its own.

## What Waraq keeps on your phone

- **Your account.** The server address, your username, and the names of any extra connection headers are kept in the app's database. Your API token and the values of the extra headers are kept in Android's encrypted storage, with a key held in the Android Keystore. Waraq sends your password to your server once, to get the token, and does not keep it.
- **Copies of your server's data.** Document lists, document details, labels, and thumbnails are kept so the app can show them at once and while you are offline. Documents that you open are kept in the app's cache folder, up to 200 MB. Your recent searches are kept too.
- **Scans and uploads.** Pages that you scan, and files that you pick or share into Waraq, are kept in the app's files folder until you upload or discard them. After an upload finishes, Waraq deletes its PDF and keeps a short record of the upload for a week, so the Uploads tab can show it.
- **Your theme choice.**
- **A crash log.** If the app hits an error, Waraq writes the time, the kind of error, the app and Android versions, the error message, and where in the code it happened. Before it writes an entry, Waraq removes your token, your header values, and anything that looks like a password or key. The log stays on your phone. It leaves the phone only if you open **Settings**, tap **Send a crash report**, and pick an app and a recipient in Android's share menu. Waraq fills in no recipient and sends the log nowhere by itself. To report a problem to the maker, send it to the address under [Contact](#contact).

Android's backup is turned off for Waraq, so none of this goes into your Google backup.

## What Waraq sends, and where

Waraq sends the following to your Paperless-ngx server, and through any proxy you put in front of it:

- your username and password or API token, to sign in,
- requests to list, search, open, and edit your documents, notes, labels, and saved views,
- the documents that you scan, pick, or share into Waraq. Waraq turns them into PDFs on the phone first.

With OpenID Connect, your browser signs in to your identity provider. Waraq reads the provider's configuration and exchanges the one-time authorization code with the provider over HTTPS. It sends the resulting ID token to your Paperless-ngx server to get its API token.

Waraq does not send your documents or your account details to the maker of Waraq.

If your server address starts with `https://`, the connection is encrypted. Waraq also allows plain `http://` for addresses on a home network or a VPN, and it warns you when you use one. That traffic is not encrypted.

## Google's document scanner

To scan paper, Waraq opens Google's document scanner, which is part of Google Play services on your phone. The scanner runs on the phone and gives Waraq only the pages that you keep. Google's ML Kit, which the scanner is built on, sends Google diagnostic and usage data, such as device and app information and performance numbers, with an identifier for each installation. Google says it does not pass this data to third parties. Read Google's [ML Kit data disclosure](https://developers.google.com/ml-kit/android-data-disclosure) for the details. Google Play services has its own terms with Google.

## Permissions

Waraq asks for network access, to reach your server, and for permission to keep the phone awake and to start again after a restart, so unfinished uploads can finish in the background. It also declares one permission of its own, which only Waraq can hold. Android uses it to stop other apps from sending messages to parts of Waraq. It does not ask for your camera, photos, files, contacts, or location. Files come in through Android's own file picker and share menu.

## How to delete your data

- To delete documents, delete them on your Paperless-ngx server. Waraq can delete them there for you.
- To remove your account from the phone, open **Settings** and tap **Sign out**. Waraq deletes your account details, your token, the saved document lists and details, your recent searches, and the scan you were working on. Uploads that have not finished stay on the phone until you sign in to that account again, or until you uninstall Waraq.
- To remove everything Waraq keeps on the phone, including the crash log, thumbnails, and opened documents, uninstall Waraq or clear its storage in Android's app settings.

Waraq creates no account of its own, so there is no account with the maker to delete.

## Children

Waraq is a tool for managing your own documents. It is not made for children.

## Changes

If this policy changes, the new version is posted on this page with a new date.

## Contact

Write to Mohammed Hakmi at [mhakmi.dev@gmail.com](mailto:mhakmi.dev@gmail.com).
