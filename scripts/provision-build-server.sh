#!/usr/bin/env bash
# =============================================================================
# InfonexAgent Android build droplet — one-shot provisioning script
#
# Target: dedicated DigitalOcean droplet 143.198.179.13 (2 vCPU / 4GB / 80GB)
# Run ON the droplet as root. Idempotent — safe to re-run.
#
# Operator runbook (from the Termux/dev machine):
#   1. scp -r build-server root@143.198.179.13:/root/
#   2. scp ~/.ssh/id_ed25519.pub root@143.198.179.13:/root/operator_key.pub
#   3. scp scripts/provision-build-server.sh root@143.198.179.13:/root/
#   4. ssh root@143.198.179.13 'bash /root/provision-build-server.sh'
#   5. Save the printed BUILD_SERVER_TOKEN + new root password.
#      Put BUILD_SERVER_URL / BUILD_SERVER_TOKEN into the platform env.
#   6. Append the printed droplet backup pubkey to infonex-prod
#      ~/.ssh/authorized_keys (enables the nightly keystore scp backup).
#
# What it does, in order:
#   1. SECURITY FIRST: install operator pubkey, disable password auth,
#      rotate the (chat-exposed) root password, ufw 22+8443 only
#   2. 4GB swapfile + vm.swappiness=10 (Gradle on 4GB RAM needs it)
#   3. Node 20, OpenJDK 17, base packages
#   4. Android SDK → /opt/android-sdk (platform-tools, android-35,
#      build-tools 35.0.0, NDK 27.1.12297006 + cmake for reanimated C++,
#      all licenses pre-accepted)
#   5. builder user, env files, Gradle memory limits
#   6. Build server → /opt/infonex-build-server, BUILD_SERVER_TOKEN,
#      systemd unit, enable + start
#   7. Crons: daily build prune (NEVER touches /var/keystores) + nightly
#      keystore tar backup scp'd to infonex-prod
# =============================================================================
set -euo pipefail

BUILD_SERVER_SRC="${BUILD_SERVER_SRC:-/root/build-server}"
OPERATOR_KEY_FILE="${OPERATOR_KEY_FILE:-/root/operator_key.pub}"
ANDROID_HOME=/opt/android-sdk
JAVA_HOME_DIR=/usr/lib/jvm/java-17-openjdk-amd64
APP_DIR=/opt/infonex-build-server
ENV_FILE=/etc/infonex-build-server.env
BUILDER_USER=builder
CMDLINE_TOOLS_URL="https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip"
PROD_HOST="ec2-34-202-232-47.compute-1.amazonaws.com"
PROD_USER="ubuntu"

log()  { echo -e "\n\033[1;36m==> $*\033[0m"; }
warn() { echo -e "\033[1;33m!!  $*\033[0m"; }

trap 'echo -e "\n\033[1;31mPROVISIONING FAILED at line $LINENO\033[0m" >&2' ERR

[ "$(id -u)" -eq 0 ] || { echo "Run as root"; exit 1; }

# -----------------------------------------------------------------------------
log "1/7 Security: SSH keys, password auth off, root password rotation, firewall"
# -----------------------------------------------------------------------------
mkdir -p /root/.ssh && chmod 700 /root/.ssh
touch /root/.ssh/authorized_keys && chmod 600 /root/.ssh/authorized_keys

if [ -f "$OPERATOR_KEY_FILE" ]; then
  while IFS= read -r key; do
    [ -n "$key" ] || continue
    grep -qF "$key" /root/.ssh/authorized_keys || echo "$key" >> /root/.ssh/authorized_keys
  done < "$OPERATOR_KEY_FILE"
  echo "Operator pubkey installed."
fi

if [ -s /root/.ssh/authorized_keys ]; then
  # sshd uses first-obtained-value-wins and Include is at the TOP of
  # sshd_config, so our file must sort BEFORE cloud-init's 50-cloud-init.conf.
  mkdir -p /etc/ssh/sshd_config.d
  cat > /etc/ssh/sshd_config.d/00-infonex-hardening.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
EOF
  # Belt-and-suspenders: neutralize cloud-init's PasswordAuthentication yes.
  if [ -f /etc/ssh/sshd_config.d/50-cloud-init.conf ]; then
    sed -i 's/^PasswordAuthentication yes/#PasswordAuthentication yes/' /etc/ssh/sshd_config.d/50-cloud-init.conf
  fi
  sshd -t && systemctl restart ssh
  echo "Password SSH auth disabled."
else
  warn "No key in /root/.ssh/authorized_keys — NOT disabling password auth (would lock you out)."
  warn "scp your pubkey to $OPERATOR_KEY_FILE and re-run."
fi

# Rotate the root password (it was exposed in chat). Console-recovery only now.
NEW_ROOT_PW="$(openssl rand -base64 24)"
echo "root:${NEW_ROOT_PW}" | chpasswd

export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq ufw curl ca-certificates gnupg unzip zip tar git openssl >/dev/null
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw allow 22/tcp  >/dev/null
ufw allow 8443/tcp >/dev/null
ufw --force enable >/dev/null
echo "Firewall: only 22 + 8443 open."

# -----------------------------------------------------------------------------
log "2/7 Swap: 4GB swapfile, swappiness=10"
# -----------------------------------------------------------------------------
if ! swapon --show | grep -q /swapfile; then
  if [ ! -f /swapfile ]; then
    fallocate -l 4G /swapfile
    chmod 600 /swapfile
    mkswap /swapfile >/dev/null
  fi
  swapon /swapfile
fi
grep -qF '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
sysctl -w vm.swappiness=10 >/dev/null
grep -qF 'vm.swappiness' /etc/sysctl.d/99-infonex.conf 2>/dev/null || echo 'vm.swappiness=10' >> /etc/sysctl.d/99-infonex.conf
free -h | sed -n '1,3p'

# -----------------------------------------------------------------------------
log "3/7 Runtimes: Node 20, OpenJDK 17"
# -----------------------------------------------------------------------------
if ! command -v node >/dev/null || [ "$(node -v | cut -c2-3)" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
apt-get install -y -qq openjdk-17-jdk-headless >/dev/null
echo "node $(node -v), npm $(npm -v), $(java -version 2>&1 | head -1)"

# -----------------------------------------------------------------------------
log "4/7 Android SDK → $ANDROID_HOME"
# -----------------------------------------------------------------------------
SDKMANAGER="$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager"
if [ ! -x "$SDKMANAGER" ]; then
  mkdir -p "$ANDROID_HOME/cmdline-tools"
  curl -fsSL -o /tmp/cmdline-tools.zip "$CMDLINE_TOOLS_URL"
  rm -rf /tmp/cmdline-tools "$ANDROID_HOME/cmdline-tools/latest"
  unzip -q /tmp/cmdline-tools.zip -d /tmp/cmdline-tools
  mv /tmp/cmdline-tools/cmdline-tools "$ANDROID_HOME/cmdline-tools/latest"
  rm -rf /tmp/cmdline-tools.zip /tmp/cmdline-tools
fi
export JAVA_HOME="$JAVA_HOME_DIR" ANDROID_HOME
yes | "$SDKMANAGER" --licenses >/dev/null 2>&1 || true
# NDK + cmake: react-native-reanimated (in the pinned expo boilerplate)
# compiles C++ — RN 0.79 pins NDK 27.1.12297006.
"$SDKMANAGER" --install \
  "platform-tools" \
  "platforms;android-35" \
  "build-tools;35.0.0" \
  "ndk;27.1.12297006" \
  "cmake;3.22.1" >/dev/null
echo "SDK components: $(ls "$ANDROID_HOME")"

grep -qF "ANDROID_HOME" /etc/environment || echo "ANDROID_HOME=$ANDROID_HOME" >> /etc/environment
grep -qF "JAVA_HOME" /etc/environment    || echo "JAVA_HOME=$JAVA_HOME_DIR"   >> /etc/environment
cat > /etc/profile.d/android.sh <<EOF
export ANDROID_HOME=$ANDROID_HOME
export JAVA_HOME=$JAVA_HOME_DIR
export PATH=\$PATH:$ANDROID_HOME/platform-tools:$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/build-tools/35.0.0
EOF

# -----------------------------------------------------------------------------
log "5/7 builder user, data dirs, Gradle memory limits"
# -----------------------------------------------------------------------------
id -u $BUILDER_USER >/dev/null 2>&1 || useradd --create-home --shell /bin/bash $BUILDER_USER
for d in /var/builds /var/keystores /var/cache/npm; do
  mkdir -p "$d"
  chown $BUILDER_USER:$BUILDER_USER "$d"
  chmod 700 "$d"
done
# Gradle occasionally self-installs missing SDK pieces — needs a writable SDK.
chown -R $BUILDER_USER:$BUILDER_USER "$ANDROID_HOME"

mkdir -p /home/$BUILDER_USER/.gradle
cat > /home/$BUILDER_USER/.gradle/gradle.properties <<'EOF'
org.gradle.jvmargs=-Xmx2048m -XX:MaxMetaspaceSize=512m
org.gradle.workers.max=2
org.gradle.daemon=true
org.gradle.parallel=false
org.gradle.caching=true
# Real phones only (QR install path) — skipping x86/x86_64 halves the C++ compile.
reactNativeArchitectures=armeabi-v7a,arm64-v8a
EOF
chown -R $BUILDER_USER:$BUILDER_USER /home/$BUILDER_USER/.gradle

# -----------------------------------------------------------------------------
log "6/7 Build server service"
# -----------------------------------------------------------------------------
[ -f "$BUILD_SERVER_SRC/server.js" ] || { echo "Missing $BUILD_SERVER_SRC/server.js — scp -r build-server root@<ip>:/root/ first"; exit 1; }
mkdir -p $APP_DIR
cp "$BUILD_SERVER_SRC/server.js" "$BUILD_SERVER_SRC/package.json" $APP_DIR/
(cd $APP_DIR && npm install --omit=dev --no-audit --no-fund >/dev/null)
# Service runs as $BUILDER_USER — files were copied by root.
chown -R $BUILDER_USER:$BUILDER_USER $APP_DIR

if [ -f $ENV_FILE ] && grep -q '^BUILD_SERVER_TOKEN=..' $ENV_FILE; then
  TOKEN="$(grep '^BUILD_SERVER_TOKEN=' $ENV_FILE | cut -d= -f2)"
  echo "Keeping existing BUILD_SERVER_TOKEN."
else
  TOKEN="$(openssl rand -hex 32)"
fi
cat > $ENV_FILE <<EOF
PORT=8443
BUILD_SERVER_TOKEN=$TOKEN
BUILDS_DIR=/var/builds
KEYSTORES_DIR=/var/keystores
NPM_CACHE_DIR=/var/cache/npm
ANDROID_HOME=$ANDROID_HOME
JAVA_HOME=$JAVA_HOME_DIR
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/cmdline-tools/latest/bin
EOF
chmod 600 $ENV_FILE

cat > /etc/systemd/system/infonex-build-server.service <<EOF
[Unit]
Description=InfonexAgent Android APK build server
After=network.target

[Service]
Type=simple
User=$BUILDER_USER
WorkingDirectory=$APP_DIR
EnvironmentFile=$ENV_FILE
ExecStart=/usr/bin/node $APP_DIR/server.js
Restart=always
RestartSec=3
# One Gradle at a time on 4GB — the service queues internally.
OOMScoreAdjust=-500

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable infonex-build-server >/dev/null 2>&1
systemctl restart infonex-build-server
sleep 2
systemctl is-active infonex-build-server

# -----------------------------------------------------------------------------
log "7/7 Crons: build pruning (keystore-safe) + nightly keystore backup"
# -----------------------------------------------------------------------------
# Prune: old build dirs + stale caches. MUST NEVER touch /var/keystores —
# keystores are irreplaceable signing identities (also escrowed in the
# platform DB, but never pruned here regardless).
cat > /usr/local/bin/infonex-build-prune.sh <<'EOF'
#!/usr/bin/env bash
# Prunes old build artifacts. /var/keystores is intentionally NEVER listed here.
set -u
for target in /var/builds; do
  case "$target" in
    /var/keystores*) echo "REFUSING to prune $target"; exit 1 ;;
  esac
  find "$target" -mindepth 1 -maxdepth 1 -type d -mtime +14 -exec rm -rf {} + 2>/dev/null
done
# Gradle dependency cache entries unused for 30+ days
find /home/builder/.gradle/caches/modules-2 -type f -atime +30 -delete 2>/dev/null
exit 0
EOF
chmod 755 /usr/local/bin/infonex-build-prune.sh

# Nightly keystore backup → infonex-prod (secondary to the Postgres escrow).
if [ ! -f /root/.ssh/id_ed25519 ]; then
  ssh-keygen -t ed25519 -N "" -f /root/.ssh/id_ed25519 -C "build-droplet-backup" >/dev/null
fi
touch /root/.ssh/config && chmod 600 /root/.ssh/config
if ! grep -q "Host infonex-prod" /root/.ssh/config; then
  cat >> /root/.ssh/config <<EOF
Host infonex-prod
    HostName $PROD_HOST
    User $PROD_USER
    IdentityFile /root/.ssh/id_ed25519
    StrictHostKeyChecking accept-new
    ConnectTimeout 15
    BatchMode yes
EOF
fi

cat > /usr/local/bin/infonex-keystore-backup.sh <<'EOF'
#!/usr/bin/env bash
# Tars /var/keystores and ships it to infonex-prod. Secondary backup only —
# the platform Postgres keystores table is authoritative.
set -u
BACKUP_DIR=/root/keystore-backups
mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
TARBALL="$BACKUP_DIR/keystores-$STAMP.tar.gz"
tar czf "$TARBALL" -C /var keystores || exit 1
# keep 14 local
ls -1t "$BACKUP_DIR"/keystores-*.tar.gz 2>/dev/null | tail -n +15 | xargs -r rm -f
# ship to prod (tolerate failure — key may not be authorized yet)
ssh infonex-prod 'mkdir -p ~/backups/keystores' 2>/dev/null \
  && scp -q "$TARBALL" infonex-prod:backups/keystores/ 2>/dev/null \
  && ssh infonex-prod 'ls -1t ~/backups/keystores/keystores-*.tar.gz 2>/dev/null | tail -n +15 | xargs -r rm -f' 2>/dev/null
exit 0
EOF
chmod 755 /usr/local/bin/infonex-keystore-backup.sh

cat > /etc/cron.d/infonex-build <<'EOF'
# InfonexAgent build droplet maintenance
33 3 * * * root /usr/local/bin/infonex-build-prune.sh >/dev/null 2>&1
12 4 * * * root /usr/local/bin/infonex-keystore-backup.sh >/dev/null 2>&1
EOF
chmod 644 /etc/cron.d/infonex-build

# -----------------------------------------------------------------------------
log "DONE — save these secrets now"
# -----------------------------------------------------------------------------
IP="$(curl -fsS -4 --max-time 5 ifconfig.me 2>/dev/null || hostname -I | awk '{print $1}')"
echo
echo "  BUILD_SERVER_URL=http://$IP:8443"
echo "  BUILD_SERVER_TOKEN=$TOKEN"
echo
echo "  New root password (console recovery only, SSH password auth is off):"
echo "  $NEW_ROOT_PW"
echo
echo "  Droplet backup pubkey — append to $PROD_USER@$PROD_HOST:~/.ssh/authorized_keys"
echo "  to enable the nightly keystore backup:"
echo "  $(cat /root/.ssh/id_ed25519.pub)"
echo
echo "  Health check:  curl -H \"Authorization: Bearer \$BUILD_SERVER_TOKEN\" http://$IP:8443/health"
echo
echo "  Note: the first APK build downloads Gradle + all Maven deps (15-25 min)."
echo "  Warm builds run 5-8 min."
