# Custom E2B sandbox template for InfonexAgent app builds.
# Bakes pre-installed node_modules for the two heaviest boilerplates
# (react-vite and expo) so sandboxes skip the 60-180s cold npm install
# that dominated build time and OOM-killed Metro on 2GB sandboxes.
#
# Manifests are generated from the live boilerplate by extract-manifests.ts —
# never edit react-vite/package.json or expo/package.json by hand.
FROM e2bdev/code-interpreter:latest

COPY react-vite/package.json /home/user/templates/react-vite/package.json
COPY expo/package.json /home/user/templates/expo/package.json
COPY VERSION /home/user/templates/VERSION

RUN cd /home/user/templates/react-vite && npm install --no-audit --no-fund && \
    cd /home/user/templates/expo && npm install --no-audit --no-fund && \
    chown -R user:user /home/user/templates
