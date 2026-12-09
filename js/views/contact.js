// The Contact view: portrait beside the About text, with the email and link
// buttons under the text, and the footer at the foot of the view. Static once
// rendered.

import { html } from "../lib/html.js";
import { mediaURL } from "../model/projects.js";

const isPDF = url => /\.pdf$/i.test(url);
export function renderContact(container, { about, contact }) {
  container.innerHTML = html`<div class="contact">
    <div class="contact__photos">
      <img class="contact__portrait" src="${mediaURL(about.portrait.src)}" alt="${about.portrait.alt}">
      ${about.snapshot && html`<img class="contact__snapshot" src="${mediaURL(about.snapshot.src)}" alt="${about.snapshot.alt}">`}
    </div>
    <div class="contact__body">
      <div class="contact__bio">${about.paragraphs.map(p => html`<p class="contact__paragraph">${p}</p>`)}</div>
      <hr class="contact__rule">
      <div class="contact__reach">
        <a class="contact__email-link" href="${contact.emailHref}">${contact.emailLabel}</a>
        <div class="contact__links">${contact.buttons.map(b =>
          html`<a class="btn btn-secondary" href="${b.url}" target="_blank" rel="noreferrer">${b.label}${
            isPDF(b.url)
              ? html`<span class="contact__link-tag">PDF</span>`
              : html`<span class="contact__link-arrow" aria-hidden="true">↗</span>`}</a>`)}</div>
      </div>
    </div>
  </div>
  <p class="contact__footer">${about.footer}</p>`;
}
