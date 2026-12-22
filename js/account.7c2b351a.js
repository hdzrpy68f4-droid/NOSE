// Account page behaviour.
//
// Every request here goes to nose's own origin. No third-party script loads on
// this page and no SDK is involved, which is why the Content Security Policy
// needed no amendment for accounts. Keep it that way: if a future change wants
// `connect-src` widened, that is a signal the design has drifted, not a small
// config tweak.
//
// No inline handlers anywhere — build.sh fails the build on inline script, and
// `script-src 'self'` would block it in the browser regardless.

(function () {
  'use strict';

  var API = '/.netlify/functions';

  function $(id) { return document.getElementById(id); }

  /* The codes in the confirmation and reset emails: 6 to 10 digits (the
     accounts project's "Email OTP Length" decides; the server takes the same
     range, so the dashboard setting can change without a deploy). Spaces in a
     pasted code are dropped; anything else is not sent. */
  var CODE = /^\d{6,10}$/;
  function codeIn(id) { return $(id).value.replace(/\s+/g, ''); }

  function show(el, visible) {
    if (el) el.hidden = !visible;
  }

  function message(el, text, tone) {
    if (!el) return;
    el.textContent = text;
    if (tone) el.setAttribute('data-tone', tone);
    else el.removeAttribute('data-tone');
    el.hidden = !text;
  }

  function busy(button, isBusy, labelWhenBusy) {
    if (!button) return;
    if (isBusy) {
      button.dataset.label = button.textContent;
      if (labelWhenBusy) button.textContent = labelWhenBusy;
      button.setAttribute('aria-busy', 'true');
      button.disabled = true;
    } else {
      if (button.dataset.label) button.textContent = button.dataset.label;
      button.removeAttribute('aria-busy');
      button.disabled = false;
    }
  }

  // Always returns { ok, status, data } — never throws, so no call site has to
  // guard against a rejected promise on a flaky connection.
  function post(path, payload) {
    /* /api/... is a function with a rate limit of its own (since 2026-11-15). */
    return fetch((path.indexOf('/api/') === 0 ? '' : API) + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(payload || {}),
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        return { ok: res.ok, status: res.status, data: data };
      });
    }).catch(function () {
      return { ok: false, status: 0, data: { message: 'Network problem. Check your connection and try again.' } };
    });
  }

  function formatDate(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  }

  // ------------------------------------------------------------- rendering

  function renderSignedIn(data) {
    $('acct-email').textContent = data.email || '—';
    $('acct-created').textContent = formatDate(data.createdAt);
    $('acct-plan').textContent = data.subscription === 'active' ? 'Paid' : 'Free';
    $('acct-expires').textContent = formatDate(data.sessionExpiresAt);

    show($('acct-loading'), false);
    show($('state-signedout'), false);
    show($('state-signedin'), true);

    if (data.degraded) {
      message($('session-message'),
        'We could not reach the account service just now, so your plan may be shown incorrectly. Your session is fine.',
        null);
    }
  }

  function renderSignedOut() {
    show($('acct-loading'), false);
    show($('state-signedin'), false);
    show($('state-signedout'), true);
  }

  function refresh() {
    return fetch(API + '/auth-me', { credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (data && data.signedIn) renderSignedIn(data);
        else renderSignedOut();
      })
      .catch(function () {
        // Fail to the signed-out view: a login form is usable, a spinner is not.
        renderSignedOut();
      });
  }

  // ----------------------------------------------------------------- tabs

  function selectTab(which) {
    var login = which === 'login';
    $('tab-login').setAttribute('aria-selected', String(login));
    $('tab-signup').setAttribute('aria-selected', String(!login));
    show($('panel-login'), login);
    show($('panel-signup'), !login);
    show($('panel-reset'), false);
  }

  // ----------------------------------------------------------------- wire

  function init() {
    $('tab-login').addEventListener('click', function () { selectTab('login'); });
    $('tab-signup').addEventListener('click', function () { selectTab('signup'); });

    /* The codes in the confirmation and reset emails, typed here (since
       2026-11-25; 13-records, "Six-digit email codes on /account/"). The
       email's link carries the same code to /account/reset/ and
       /account/confirmed/ (since 2026-12-14). */
    var codeEmail = '';    // the address a sign-up code is for
    var codePassword = ''; // the password typed with it; sent with the code, held nowhere else
    var resetEmail = '';   // the address a reset code is for

    function showSignupCode(email, password, text, tone) {
      codeEmail = email;
      codePassword = password;
      selectTab('signup');
      show($('signup-form'), false);
      show($('signup-code'), true);
      $('signup-code-sent').textContent = 'Enter the code from the email to ' + email + '.';
      $('signup-code-input').value = '';
      message($('signup-code-message'), text, tone);
      $('signup-code-input').focus();
    }

    function hideSignupCode() {
      codePassword = '';
      show($('signup-code'), false);
      show($('signup-form'), true);
      message($('signup-code-message'), '', null);
    }

    function resetToRequest() {
      show($('reset-code'), false);
      show($('reset-request'), true);
      $('reset-code-input').value = '';
      $('reset-password').value = '';
      message($('reset-code-message'), '', null);
      message($('reset-message'), '', null);
    }

    $('show-reset').addEventListener('click', function () {
      resetToRequest();
      show($('panel-login'), false);
      show($('panel-signup'), false);
      show($('panel-reset'), true);
      $('reset-email').value = $('login-email').value;
      $('reset-email').focus();
    });

    $('hide-reset').addEventListener('click', function () { selectTab('login'); });
    $('reset-code-back').addEventListener('click', function () {
      resetToRequest();
      selectTab('login');
    });

    // --- sign in
    function doLogin() {
      var btn = $('login-submit');
      if (btn.disabled) return;   // Enter during a request sent it twice (2026-11-30 audit)
      var email = $('login-email').value.trim();
      var password = $('login-password').value;

      if (!email || !password) {
        message($('login-message'), 'Enter your email and password.', 'error');
        return;
      }

      message($('login-message'), '', null);
      busy(btn, true, 'Signing in…');

      post('/api/auth-login', { email: email, password: password }).then(function (res) {
        busy(btn, false);
        if (res.ok) {
          $('login-password').value = '';
          refresh();
          return;
        }
        /* Not confirmed yet: the way back to the code step for someone who
           closed the tab after signing up. */
        if (res.status === 403 && res.data && res.data.error === 'email-not-confirmed') {
          $('login-password').value = '';
          message($('login-message'), '', null);
          showSignupCode(email, password, res.data.message || 'Confirm your email address first.', 'error');
          return;
        }
        message($('login-message'),
          (res.data && res.data.message) || 'Sign in failed. Try again.',
          'error');
      });
    }

    $('login-submit').addEventListener('click', doLogin);
    $('login-password').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') doLogin();
    });

    // --- create account
    $('signup-submit').addEventListener('click', function () {
      var btn = $('signup-submit');
      var email = $('signup-email').value.trim();
      var password = $('signup-password').value;

      if (!email) {
        message($('signup-message'), 'Enter your email address.', 'error');
        return;
      }
      if (password.length < 10) {
        message($('signup-message'), 'Your password needs at least 10 characters.', 'error');
        return;
      }
      if (!$('signup-age').checked) {
        message($('signup-message'), 'Please confirm you are 21 or over.', 'error');
        return;
      }

      message($('signup-message'), '', null);
      busy(btn, true, 'Creating…');

      post('/api/auth-signup', { email: email, password: password, ageAttested: true })
        .then(function (res) {
          busy(btn, false);
          if (res.ok) {
            $('signup-password').value = '';
            // The server answers identically whether or not the address was
            // already registered, so this message and the code step must stay
            // identical too — varying them here would undo the enumeration
            // resistance the endpoint was written to provide.
            message($('signup-message'), '', null);
            showSignupCode(email, password,
              (res.data && res.data.message) || 'Check your email for a code, or use the link in it.',
              'ok');
            // If confirmation is disabled server-side a session already exists.
            setTimeout(refresh, 600);
            return;
          }
          message($('signup-message'),
            (res.data && res.data.message) || 'That did not work. Check the address and try again.',
            'error');
        });
    });

    // --- confirm a new account by its code: signed in at once
    function doConfirmCode() {
      var btn = $('signup-code-submit');
      if (btn.disabled) return;
      var code = codeIn('signup-code-input');
      if (!CODE.test(code)) {
        message($('signup-code-message'), 'Enter the code from the email.', 'error');
        return;
      }
      message($('signup-code-message'), '', null);
      busy(btn, true, 'Confirming…');
      post('/auth-confirm', { email: codeEmail, code: code, password: codePassword }).then(function (res) {
        busy(btn, false);
        if (res.ok) {
          hideSignupCode();
          refresh();
          return;
        }
        message($('signup-code-message'),
          (res.data && res.data.message) || 'Your address could not be confirmed just now. Try again in a moment.',
          'error');
      });
    }

    $('signup-code-submit').addEventListener('click', doConfirmCode);
    $('signup-code-input').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') doConfirmCode();
    });
    $('signup-code-restart').addEventListener('click', function () {
      hideSignupCode();
      $('signup-email').focus();
    });

    // --- reset
    $('reset-submit').addEventListener('click', function () {
      var btn = $('reset-submit');
      var email = $('reset-email').value.trim();
      if (!email) {
        message($('reset-message'), 'Enter your email address.', 'error');
        return;
      }
      busy(btn, true, 'Sending…');
      post('/auth-reset', { email: email }).then(function (res) {
        busy(btn, false);
        if (!res.ok) {
          message($('reset-message'),
            (res.data && res.data.message) || 'That did not work. Try again in a moment.', 'error');
          return;
        }
        // One answer for every address (auth-reset.js), so one step for all.
        resetEmail = email;
        message($('reset-message'), '', null);
        show($('reset-request'), false);
        show($('reset-code'), true);
        $('reset-code-sent').textContent = 'Enter the code from the email to ' + email + ', and a new password.';
        message($('reset-code-message'),
          (res.data && res.data.message) || 'If that address has an account, an email with a code is on its way.',
          'ok');
        $('reset-code-input').focus();
      });
    });

    // --- finish a reset by its code; then sign in with the new password
    function doResetCode() {
      var btn = $('reset-code-submit');
      if (btn.disabled) return;
      var code = codeIn('reset-code-input');
      var password = $('reset-password').value;
      if (!CODE.test(code)) {
        message($('reset-code-message'), 'Enter the code from the email.', 'error');
        return;
      }
      if (password.length < 10) {
        message($('reset-code-message'), 'Use at least 10 characters.', 'error');
        return;
      }
      message($('reset-code-message'), '', null);
      busy(btn, true, 'Setting…');
      post('/auth-reset-finish', { email: resetEmail, code: code, password: password }).then(function (res) {
        busy(btn, false);
        if (res.ok) {
          resetToRequest();
          selectTab('login');
          $('login-email').value = resetEmail;
          $('login-password').value = '';
          message($('login-message'),
            (res.data && res.data.message) || 'Your password is changed. Sign in with the new one.', 'ok');
          $('login-password').focus();
          return;
        }
        message($('reset-code-message'),
          (res.data && res.data.message) || 'The password could not be set. Try again in a moment.', 'error');
      });
    }

    $('reset-code-submit').addEventListener('click', doResetCode);
    ['reset-code-input', 'reset-password'].forEach(function (id) {
      $(id).addEventListener('keydown', function (e) {
        if (e.key === 'Enter') doResetCode();
      });
    });

    // --- log out
    $('logout').addEventListener('click', function () {
      var btn = $('logout');
      busy(btn, true, 'Signing out…');
      post('/auth-logout', {}).then(function (res) {
        busy(btn, false);
        // Status 0: no reply came, so they may well still be signed in.
        if (res.status === 0) { message($('session-message'), res.data.message, 'error'); return; }
        message($('session-message'), '', null);
        refresh();
      });
    });

    $('logout-all').addEventListener('click', function () {
      var btn = $('logout-all');
      busy(btn, true, 'Signing out…');
      post('/auth-logout', { everywhere: true }).then(function (res) {
        busy(btn, false);
        if (res.status === 0) { message($('session-message'), res.data.message, 'error'); return; }
        message($('session-message'), '', null);
        // The cookie is cleared even when the sweep failed: show the signed-out
        // view, then say why the other devices may still be signed in.
        refresh().then(function () {
          if (!res.ok && res.data && res.data.message) message($('login-message'), res.data.message, 'error');
        });
      });
    });

    // --- delete
    var confirmField = $('delete-confirm');
    var deleteBtn = $('delete-submit');

    confirmField.addEventListener('input', function () {
      deleteBtn.disabled = confirmField.value.trim() !== 'DELETE';
    });

    deleteBtn.addEventListener('click', function () {
      if (confirmField.value.trim() !== 'DELETE') return;

      busy(deleteBtn, true, 'Deleting…');
      post('/account-delete', { confirm: 'DELETE' }).then(function (res) {
        busy(deleteBtn, false);
        deleteBtn.disabled = true;
        confirmField.value = '';

        if (res.ok && res.data && res.data.status === 'deleted') {
          message($('delete-message'), 'Your account and any synced data have been erased.', 'ok');
          setTimeout(refresh, 1200);
          return;
        }

        // A partial failure must not read as success — the privacy page
        // promises deletion means deletion, so a half-done run gets said out
        // loud and followed up by hand.
        message($('delete-message'),
          (res.data && res.data.message) || 'Deletion did not complete. Please contact us so we can finish it.',
          'error');
      });
    });

    refresh();
  }

  /* What an email's link carries (since 2026-12-14; 13-records, "Email links
     carry the code"): https://nose-app.com/account/<page>/#code=<code>&type=<type>.
     The code is after "#", which a browser never sends to a server, so it is
     in no request log; it is read once and taken out of the address at once,
     so it stays in neither the history nor a Referer. Nothing is sent until
     the person presses the button, so an email scanner that opens the link
     does not use the code up. The address is NOT in the link (a "+" in an
     address would turn into a space): the person types it.
       code    a link of the new kind, 6 to 10 digits
       older   a link from an email sent before: it carries a hash of the code
               (token_hash) or Supabase's own session (access_token). Neither is
               sent anywhere - the server refuses a token_hash - and the code is
               written in that email's text, so the page asks for it.
       session Supabase's session, as the older kind of link brings it */
  function readLink(type) {
    var hash = new URLSearchParams(location.hash.replace(/^#/, ''));
    var query = new URLSearchParams(location.search);
    var right = hash.get('type') === type || query.get('type') === type;
    var code = right ? (hash.get('code') || '') : '';
    if (!CODE.test(code)) code = '';
    var session = right && !!hash.get('access_token');
    var older = right && !code && (!!hash.get('token_hash') || !!query.get('token_hash'));
    if (location.search || location.hash) history.replaceState(null, '', location.pathname);
    return { code: code, older: older, session: session, hash: hash, query: query };
  }

  /* /account/reset/ (since 2026-11-14; PARSER-HANDOFF s13, "A password reset
     that finishes"): the address, the code and the new password go to
     auth-reset-finish when the button is pressed - the same request as a code
     typed on /account/. */
  function initReset() {
    var link = readLink('recovery');
    var older = link.older || link.session;
    if (!link.code && !older) {
      show($('newpass-form'), false);
      show($('newpass-nolink'), true);
      return;
    }
    show($('newpass-older'), !link.code);
    $('newpass-code').value = link.code;
    $('newpass-email').focus();
    $('newpass-submit').addEventListener('click', function () {
      var btn = $('newpass-submit');
      if (btn.disabled) return;
      var email = $('newpass-email').value.trim();
      var code = codeIn('newpass-code');
      var password = $('newpass-password').value;
      if (!email) {
        message($('newpass-message'), 'Enter the email address the code was sent to.', 'error');
        return;
      }
      if (!CODE.test(code)) {
        message($('newpass-message'), 'Enter the code from the email.', 'error');
        return;
      }
      if (password.length < 10) {
        message($('newpass-message'), 'Use at least 10 characters.', 'error');
        return;
      }
      message($('newpass-message'), '', null);
      busy(btn, true, 'Setting…');
      post('/auth-reset-finish', { email: email, code: code, password: password }).then(function (res) {
        busy(btn, false);
        if (res.ok) {
          $('newpass-password').value = '';
          show($('newpass-form'), false);
          message($('newpass-message'), '', null);
          var done = $('newpass-done');
          done.insertAdjacentText('afterbegin', (res.data && res.data.message) || 'Your password is changed. Sign in with the new one.');
          done.insertBefore(document.createElement('br'), done.querySelector('a'));
          show(done, true);
          return;
        }
        message($('newpass-message'),
          (res.data && res.data.message) || 'The password could not be set. Try again in a moment.', 'error');
      });
    });
  }

  /* /account/confirmed/ (since 2026-11-15, PARSER-HANDOFF s13, "A confirmation
     page"). Since 2026-12-14 the email's link carries the code (readLink), and
     the page asks for the address and the password too: the same request as a
     code typed on /account/, which signs the person in at once and puts the
     password they typed on the account. An email sent before 2026-11-16 passes
     through Supabase, which sends the browser here with its session after "#"
     - or an error; NOSE signs people in with its own sessions, so that session
     is dropped, sent nowhere, and the page says which it was. */
  function initConfirmed() {
    var link = readLink('signup');
    var ok = link.session;
    /* Supabase writes a failed link's error after "#", and may write it
       after "?" as well; either one is enough. */
    var failed = !ok && !!(link.hash.get('error') || link.hash.get('error_code') || link.query.get('error') || link.query.get('error_code'));
    if (!ok && (link.code || link.older)) {
      show($('confirmed-nolink'), false);
      show($('confirmed-signin'), false);
      show($('confirmed-ask'), true);
      show($('confirmed-older'), !link.code);
      $('confirmed-code').value = link.code;
      $('confirmed-email').focus();
      $('confirmed-submit').addEventListener('click', function () {
        var btn = $('confirmed-submit');
        if (btn.disabled) return;
        var email = $('confirmed-email').value.trim();
        var code = codeIn('confirmed-code');
        var password = $('confirmed-password').value;
        if (!email) {
          message($('confirmed-message'), 'Enter the email address you signed up with.', 'error');
          return;
        }
        if (!CODE.test(code)) {
          message($('confirmed-message'), 'Enter the code from the email.', 'error');
          return;
        }
        if (password.length < 10) {
          message($('confirmed-message'), 'Use at least 10 characters.', 'error');
          return;
        }
        message($('confirmed-message'), '', null);
        busy(btn, true, 'Confirming…');
        post('/auth-confirm', { email: email, code: code, password: password }).then(function (res) {
          busy(btn, false);
          if (res.ok) {
            $('confirmed-password').value = '';
            show($('confirmed-ask'), false);
            show($('confirmed-done'), true);
            return;
          }
          message($('confirmed-message'),
            (res.data && res.data.message) || 'Your address could not be confirmed just now. Try again in a moment.', 'error');
        });
      });
      return;
    }
    show($('confirmed-ok'), ok);
    show($('confirmed-failed'), failed);
    show($('confirmed-nolink'), !ok && !failed);
  }

  var start = document.getElementById('panel-newpass') ? initReset
    : document.getElementById('panel-confirmed') ? initConfirmed : init;
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
}());
