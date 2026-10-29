// Demo form -> the CRM's website lead capture API. No libraries.
(function () {
  'use strict';

  var cfg = window.CRM_SITE || {};
  var form = document.getElementById('demo-form');
  if (!form) return;

  var button = document.getElementById('send');
  var status = document.getElementById('status');

  function setError(name, message) {
    var el = form.querySelector('.err[data-for="' + name + '"]');
    if (el) el.textContent = message || '';
  }

  function say(text, ok) {
    status.textContent = text;
    status.className = 'status ' + (ok ? 'ok' : 'bad');
  }

  // Same rule the CRM applies: an Indian 10-digit number, or an international one with +.
  function cleanPhone(raw) {
    var value = String(raw || '').replace(/[\s()-]/g, '');
    return /^\+?[0-9]{10,15}$/.test(value) ? value : null;
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    say('', true);
    ['full_name', 'phone', 'email'].forEach(function (n) { setError(n, ''); });

    var data = new FormData(form);
    var name = String(data.get('full_name') || '').trim();
    var phone = cleanPhone(data.get('phone'));
    var email = String(data.get('email') || '').trim();

    var bad = false;
    if (name.length < 2) { setError('full_name', 'Please enter your name.'); bad = true; }
    if (!phone) { setError('phone', 'Enter a 10-digit mobile number, like 98765 43210.'); bad = true; }
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { setError('email', 'That email does not look right.'); bad = true; }
    if (bad) return;

    // A bot filled the hidden field: look successful, send nothing.
    if (String(data.get('company_site') || '') !== '') {
      form.reset();
      say('Thank you. We will call you shortly.', true);
      return;
    }

    if (!cfg.API_URL || !cfg.PUBLIC_KEY) {
      say('This form is not connected yet. Please try again later.', false);
      return;
    }

    // The CRM lead type accepts a short list of fields; the rest goes into notes.
    var notes = [
      'Source: CRM website demo form',
      data.get('company') ? 'Business: ' + String(data.get('company')).trim() : '',
      data.get('interest') ? 'Sells: ' + data.get('interest') : '',
      data.get('message') ? 'Message: ' + String(data.get('message')).trim() : '',
    ].filter(Boolean).join('\n');

    var payload = { full_name: name, phone: phone, notes: notes };
    if (email) payload.email = email;
    if (data.get('whatsapp')) payload.whatsapp_opt_in = true;

    button.disabled = true;
    button.textContent = 'Sending...';

    fetch(cfg.API_URL.replace(/\/$/, '') + '/api/capture/v1/leads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': cfg.PUBLIC_KEY },
      body: JSON.stringify(payload),
    })
      .then(function (res) {
        if (res.status === 201) {
          form.reset();
          say('Thank you. We will call you shortly to arrange your demo.', true);
          return;
        }
        if (res.status === 429) { say('Too many requests just now. Please try again in a minute.', false); return; }
        return res.json().then(function (body) {
          say((body && body.message) || 'Sorry, that did not go through. Please try again.', false);
        }, function () {
          say('Sorry, that did not go through. Please try again.', false);
        });
      })
      .catch(function () {
        say('Could not reach the server. Please check your connection and try again.', false);
      })
      .then(function () {
        button.disabled = false;
        button.textContent = 'Request a demo';
      });
  });
})();
