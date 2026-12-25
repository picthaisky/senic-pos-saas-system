// senic-pos-saas-system on Jenkins: GitHub -> Jenkins -> Harbor -> Portainer.
//
//   Every branch and pull request   the checks below, and the two images are built. Nothing is
//                                   published.
//   main                            the same, then the images are published to the registry under
//                                   one tag (sha- and 12 characters of the commit). After a person
//                                   approves, Portainer redeploys the stack it made from this
//                                   repository with that tag, and the run waits until /health
//                                   reports it.
//
// Two checks of .github/workflows/ci.yml are not here: the integration contract and the stack
// end-to-end (with the browser tests). Each starts a stack of its own, under names, on a network
// and on ports that the host of this Jenkins may already use for production. GitHub Actions runs
// them on every pull request.
//
// Setting this up, and what to do when a run fails: deploy/README.md, "Release ด้วย Jenkins".
// The server's addresses are Jenkins' own settings (SENIC_*), its secrets are Jenkins credentials:
// none of them is in this repository.
//
// Jenkins needs only git and the docker CLI. Every tool runs in a container
// (deploy/jenkins/in-container.sh). Keep this file UTF-8 without a BOM.

pipeline {
  // No executor is held while a run waits for a person.
  agent none

  options {
    // One run of a branch at a time, in order: an older release never comes after a newer one.
    disableConcurrentBuilds()
    buildDiscarder(logRotator(numToKeepStr: '30'))
    timestamps()
  }

  triggers {
    // GitHub's webhook (https://<jenkins>/github-webhook/). The poll is for a webhook that did not arrive.
    githubPush()
    pollSCM('H/5 * * * *')
  }

  parameters {
    booleanParam(name: 'DEPLOY', defaultValue: true,
      description: 'On main: after the images are published, ask a person and deploy them. Off: publish only.')
    booleanParam(name: 'SCAN_IMAGES', defaultValue: false,
      description: 'Scan the images with Trivy before anything is published. A HIGH or CRITICAL finding that has a fix fails the run.')
  }

  environment {
    // The ids of the Jenkins credentials (deploy/README.md).
    GIT_CREDENTIALS = 'github-pat'
    REGISTRY_CREDENTIALS = 'harbor-robot-push'
    PORTAINER_CREDENTIALS = 'portainer-api-key-prod'
    // The images of deploy/docker-compose.yml: this name, then -api and -web.
    IMAGE_NAME = 'senic-pos-saas-system'
  }

  stages {
    stage('Checks and images') {
      agent any
      options { timeout(time: 90, unit: 'MINUTES') }

      stages {
        stage('Prepare') {
          steps {
            script {
              // GIT_BRANCH has the remote's name in front, BRANCH_NAME (a Multibranch job) is the branch's
              // own name: a branch that is called origin/main is not main.
              String branch = env.BRANCH_NAME ?: (env.GIT_BRANCH ?: '').replaceFirst('^origin/', '')
              env.RELEASE = (branch == 'main' && !env.CHANGE_ID && !env.TAG_NAME) ? 'true' : 'false'
              env.IMAGE_TAG = 'sha-' + sh(script: 'git rev-parse HEAD', returnStdout: true).trim().substring(0, 12)
              // true, false, or the run stops: half a setup is a mistake, not a choice.
              env.DEPLOY_SET_UP = sh(returnStdout: true, script: '''
                set -eu
                if [ "$RELEASE" = true ] && [ -z "${SENIC_IMAGE_REGISTRY:-}" ]; then
                  echo "SENIC_IMAGE_REGISTRY is not set in Jenkins, so there is nowhere to publish (deploy/README.md, Release with Jenkins)." >&2
                  exit 1
                fi
                # Found here, and not after the checks at the first push.
                if [ "$RELEASE" = true ] && ! printf %s "$SENIC_IMAGE_REGISTRY" | grep -Eq '^[a-z0-9][a-z0-9.-]*(:[0-9]+)?(/[a-z0-9][a-z0-9._-]*)+$'; then
                  echo "SENIC_IMAGE_REGISTRY in Jenkins is \\"$SENIC_IMAGE_REGISTRY\\". It must be the registry's host and the project's name in lower case, such as harbor.example.com/senic: without https, and not the address of a page." >&2
                  exit 1
                fi
                # The address of a project's page in Harbor, without https, looks like a registry's path.
                case "${SENIC_IMAGE_REGISTRY:-}" in
                  */harbor/projects/* | */repositories)
                    if [ "$RELEASE" = true ]; then
                      echo "SENIC_IMAGE_REGISTRY in Jenkins is \\"$SENIC_IMAGE_REGISTRY\\", which is the address of a page in Harbor. It must be the registry's host and the project's name as the list of projects shows it, such as harbor.example.com/senic." >&2
                      exit 1
                    fi ;;
                esac
                # This product is deployed once its health address is set. Portainer's address is
                # one setting for every product, so it alone says nothing about this one.
                if [ -z "${SENIC_POS_HEALTH_URL:-}" ]; then
                  echo false
                elif [ -z "${SENIC_PORTAINER_URL:-}" ]; then
                  echo "The deploy is only partly set up: SENIC_POS_HEALTH_URL is set in Jenkins and SENIC_PORTAINER_URL is not. Set both, or remove SENIC_POS_HEALTH_URL." >&2
                  exit 1
                elif [ -z "${SENIC_DEPLOY_APPROVERS:-}" ]; then
                  echo "The deploy is set up, but SENIC_DEPLOY_APPROVERS is not set in Jenkins: nobody is named who may approve a deployment to production. Set it to the Jenkins users or groups who may, separated by commas." >&2
                  exit 1
                else
                  echo true
                fi
              ''').trim()
              // What is not a release gets a name no registry has: it can never be pushed, or taken for one.
              env.IMAGE_REGISTRY = env.RELEASE == 'true' ? env.SENIC_IMAGE_REGISTRY : 'ci.local/senic'
              // Releases and everything else each have their own folder of downloaded packages: what
              // a check of a branch left there is not what a check of a release runs.
              env.CI_CACHE = env.RELEASE == 'true' ? 'pos-main' : 'pos-branches'
              // A check's container gets this checkout to write in, .git and the launcher included.
              // So the launcher that starts the containers, and the checkout as it is now, before
              // any check ran, are kept where no container can reach: the images are built from that.
              env.CI_TOOLS = sh(returnStdout: true, script: '''
                set -eu
                # What a run that was killed left behind.
                find /tmp -maxdepth 1 -name 'senic-ci-*' -mmin +1440 -exec rm -rf {} + 2> /dev/null || true
                dir="$(mktemp -d /tmp/senic-ci-XXXXXXXX)"
                cp deploy/jenkins/in-container.sh deploy/jenkins/Dockerfile "$dir/"
                tar -cf "$dir/checkout.tar" .
                echo "$dir"
              ''').trim()
              currentBuild.description = env.IMAGE_TAG
              echo "${env.IMAGE_TAG}: ${env.RELEASE == 'true' ? 'a release of main' : 'checks only, nothing is published'}"
            }
          }
        }

        // The Portainer script, this pipeline's own script, and the stack file as Docker Compose
        // reads it. Nothing is started.
        stage('Deployment files') {
          steps {
            sh '''
              sh "$CI_TOOLS/in-container.sh" tools sh -euc '
                node --test deploy/portainer.test.mjs deploy/compose.test.mjs deploy/jenkins.test.mjs deploy/web-headers.test.mjs
                sh -n deploy/jenkins/in-container.sh
                POSTGRES_PASSWORD=placeholder JWT_KEY=placeholder docker compose -f deploy/docker-compose.yml config --quiet
              '
            '''
          }
        }

        // The tests make their databases on a PostgreSQL of this run alone (SENIC_TEST_POSTGRES),
        // on a network nothing else is on. Both are removed afterwards, also when the run is stopped.
        stage('Backend') {
          steps {
            sh '''
              set -eu
              run="senic-ci-$$-$(date +%s)"
              cleanup() {
                docker rm --force --volumes "$run-db" > /dev/null 2>&1 || true
                docker network rm "$run" > /dev/null 2>&1 || true
              }
              trap cleanup EXIT
              trap 'exit 143' HUP INT TERM
              docker network create "$run" > /dev/null
              docker run --detach --name "$run-db" --network "$run" --network-alias db \
                --env POSTGRES_PASSWORD=only-for-this-run postgres:16-alpine -c max_connections=1000 > /dev/null
              ready=no
              for attempt in $(seq 1 60); do
                # Over TCP: while the image is still setting itself up, PostgreSQL answers on its socket only.
                if docker exec "$run-db" pg_isready --quiet --host 127.0.0.1 --username postgres; then ready=yes; break; fi
                sleep 2
              done
              if [ "$ready" != yes ]; then
                docker logs --tail 50 "$run-db" >&2 || true
                echo "PostgreSQL for the tests did not start." >&2
                exit 1
              fi
              export SENIC_TEST_POSTGRES='Host=db;Username=postgres;Password=only-for-this-run'
              sh "$CI_TOOLS/in-container.sh" --network "$run" --env SENIC_TEST_POSTGRES dotnet sh -euc '
                cd backend
                dotnet test --configuration Release
              '
            '''
          }
        }

        stage('Frontend') {
          steps {
            sh '''
              sh "$CI_TOOLS/in-container.sh" tools sh -euc '
                cd frontend
                npm ci
                npm run lint
                npm run format:check
                npm test
                npm run build
                npm run check:bundle
                npm run check:pwa
              '
            '''
          }
        }

        // Both, from what is committed, taken from the checkout that was kept before the checks
        // ran: a check could have changed any file here, and what git reads. Base images are
        // pulled, so their security fixes reach a release. The images stay on this host.
        stage('Images') {
          steps {
            sh '''
              set -eu
              find . -mindepth 1 -maxdepth 1 -exec rm -rf {} +
              tar -xf "$CI_TOOLS/checkout.tar"
              here="sha-$(git rev-parse HEAD | cut -c1-12)"
              [ "$here" = "$IMAGE_TAG" ] || { echo "The checkout that was kept is $here, not $IMAGE_TAG." >&2; exit 1; }
              [ -z "$(git status --porcelain)" ] || { echo "The checkout that was kept has changes of its own." >&2; exit 1; }
              commit="$(git rev-parse HEAD)"
              git archive --format=tar HEAD:backend | docker build --pull --build-arg APP_VERSION="$IMAGE_TAG" \
                --label org.opencontainers.image.revision="$commit" --tag "$IMAGE_REGISTRY/$IMAGE_NAME-api:$IMAGE_TAG" -
              git archive --format=tar HEAD:frontend | docker build --pull \
                --label org.opencontainers.image.revision="$commit" --tag "$IMAGE_REGISTRY/$IMAGE_NAME-web:$IMAGE_TAG" -
            '''
          }
        }

        stage('Scan') {
          when { expression { params.SCAN_IMAGES } }
          steps {
            sh '''
              set -eu
              command -v trivy > /dev/null || { echo "Trivy is not installed in this Jenkins (INSTALL_TRIVY=true in its image)." >&2; exit 1; }
              # Every image is scanned before the run stops, so one run shows all there is to fix.
              found=
              for name in api web; do
                trivy image --quiet --cache-dir "$JENKINS_HOME/caches/trivy" --severity HIGH,CRITICAL --ignore-unfixed --exit-code 1 "$IMAGE_REGISTRY/$IMAGE_NAME-$name:$IMAGE_TAG" || found="$found $name"
              done
              [ -z "$found" ] || { echo "Trivy found HIGH or CRITICAL vulnerabilities that have a fix in:$found. Nothing was published." >&2; exit 1; }
            '''
          }
        }

        // A tag the registry already has is never replaced. What is pushed is what the stage
        // before built, and what was scanned.
        stage('Publish') {
          when { expression { env.RELEASE == 'true' } }
          steps {
            withCredentials([usernamePassword(credentialsId: env.REGISTRY_CREDENTIALS, usernameVariable: 'REGISTRY_USER', passwordVariable: 'REGISTRY_PASSWORD')]) {
              sh '''
                # No command of this step is echoed: one of them has the password.
                set +x
                set -eu
                # The sign-in is kept beside the launcher, where no check could put a file, and removed.
                export DOCKER_CONFIG="$CI_TOOLS/docker"
                host="${IMAGE_REGISTRY%%/*}"
                finish() {
                  docker logout "$host" > /dev/null 2>&1 || true
                  rm -rf "$DOCKER_CONFIG"
                }
                trap finish EXIT
                trap 'exit 143' HUP INT TERM
                rm -rf "$DOCKER_CONFIG"
                mkdir -p "$DOCKER_CONFIG"
                printf %s "$REGISTRY_PASSWORD" | docker login "$host" --username "$REGISTRY_USER" --password-stdin
                insecure=
                if [ "${SENIC_IMAGE_REGISTRY_INSECURE:-}" = true ]; then insecure=--insecure; fi
                for name in api web; do
                  image="$IMAGE_REGISTRY/$IMAGE_NAME-$name:$IMAGE_TAG"
                  if said="$(docker manifest inspect $insecure "$image" 2>&1 > /dev/null)"; then
                    echo "$image is already published and stays as it is."
                  else
                    # "It is not there" is the only answer after which it is pushed. Taking a registry
                    # that could not be asked for an empty one could replace a published image.
                    case "$said" in
                      *"no such manifest"* | *"manifest unknown"* | *"name unknown"* | *"not found"* | *denied* | *unauthorized*) docker push "$image" ;;
                      *) echo "Could not ask the registry about $image, so nothing more was pushed: $said" >&2; exit 1 ;;
                    esac
                  fi
                done
              '''
            }
            script {
              currentBuild.description = "${env.IMAGE_TAG} published" + (env.DEPLOY_SET_UP == 'true' && params.DEPLOY ? '' : ', not deployed')
              if (env.DEPLOY_SET_UP != 'true') {
                echo "Not deployed: the deploy is not set up in Jenkins. Set IMAGE_REGISTRY=${env.IMAGE_REGISTRY} and IMAGE_TAG=${env.IMAGE_TAG} in the stack to run this release (deploy/README.md)."
              }
            }
          }
        }
      }

      post {
        always {
          // Images that were not published are of no further use on this host.
          sh '''
            case "${CI_TOOLS:-}" in /tmp/senic-ci-*) rm -rf "$CI_TOOLS" ;; esac
            if [ "${RELEASE:-}" != true ] && [ -n "${IMAGE_TAG:-}" ]; then
              for name in api web; do
                docker image rm "ci.local/senic/$IMAGE_NAME-$name:$IMAGE_TAG" > /dev/null 2>&1 || true
              done
            fi
          '''
          deleteDir()
        }
      }
    }

    // Production is the owner's decision. Nobody answers within four hours: the run ends, the
    // images stay published, and nothing was deployed.
    stage('Approve') {
      when { expression { env.RELEASE == 'true' && env.DEPLOY_SET_UP == 'true' && params.DEPLOY } }
      options { timeout(time: 4, unit: 'HOURS') }
      steps {
        // SENIC_DEPLOY_APPROVERS: the users or groups of Jenkins who may answer, separated by commas.
        // An administrator of Jenkins may always answer. The log names who did.
        script {
          String by = input(message: "Deploy ${env.IMAGE_TAG} of Senic POS to production? Check first that the backup container is healthy and the disk has room (deploy/README.md).",
            ok: 'Deploy', submitter: env.SENIC_DEPLOY_APPROVERS, submitterParameter: 'APPROVED_BY')
          echo "${env.IMAGE_TAG} was approved for production by ${by}."
        }
      }
    }

    // Sets IMAGE_REGISTRY and IMAGE_TAG in the stack, keeps every other variable, has Portainer take
    // the compose file from Git again, and waits until /health reports this release.
    stage('Deploy') {
      agent any
      when {
        beforeAgent true
        expression { env.RELEASE == 'true' && env.DEPLOY_SET_UP == 'true' && params.DEPLOY }
      }
      steps {
        // An hour for the steps themselves, not counting the wait for an executor. A run that is
        // stopped here is not undone: Portainer goes on with what it was asked.
        timeout(time: 60, unit: 'MINUTES') {
          // This stage has a checkout of its own, in which nothing ran but this repository's own
          // deploy script. It must be the commit the images were built from, and the deploy must
          // still be set up: removing a setting while a run waits stops it here, before anything.
          sh '''
            set -eu
            here="sha-$(git rev-parse HEAD | cut -c1-12)"
            [ "$here" = "$IMAGE_TAG" ] || { echo "This checkout is $here, but the release that was built and approved is $IMAGE_TAG. Nothing was deployed." >&2; exit 1; }
            [ -n "${SENIC_PORTAINER_URL:-}" ] || { echo "SENIC_PORTAINER_URL was removed from Jenkins while this run waited. Nothing was deployed." >&2; exit 1; }
            [ -n "${SENIC_POS_HEALTH_URL:-}" ] || { echo "SENIC_POS_HEALTH_URL was removed from Jenkins while this run waited. Nothing was deployed." >&2; exit 1; }
          '''
          withCredentials([string(credentialsId: env.PORTAINER_CREDENTIALS, variable: 'PORTAINER_API_KEY')]) {
            sh '''
              # No command of this step is echoed: the key is in its environment.
              set +x
              set -eu
              export PORTAINER_URL="$SENIC_PORTAINER_URL"
              export PORTAINER_STACK_NAME="${SENIC_POS_STACK_NAME:-}"
              export PORTAINER_STACK_ID="${SENIC_POS_STACK_ID:-}"
              # With the health address, an answer that did not come in time is left to the next step to judge.
              export HEALTH_URL="$SENIC_POS_HEALTH_URL"
              sh deploy/jenkins/in-container.sh --env PORTAINER_URL --env PORTAINER_API_KEY --env PORTAINER_STACK_NAME \
                --env PORTAINER_STACK_ID --env IMAGE_REGISTRY --env IMAGE_TAG --env HEALTH_URL tools node deploy/portainer.mjs deploy
            '''
          }
          // Fifteen minutes unless Jenkins says otherwise: a Portainer that answers before it has
          // pulled, backed up and started leaves all of that to this wait.
          sh '''
            set -eu
            export HEALTH_URL="$SENIC_POS_HEALTH_URL"
            export EXPECTED_VERSION="$IMAGE_TAG"
            export HEALTH_TIMEOUT_SECONDS="${SENIC_HEALTH_TIMEOUT_SECONDS:-900}"
            sh deploy/jenkins/in-container.sh --env HEALTH_URL --env EXPECTED_VERSION --env HEALTH_TIMEOUT_SECONDS tools node deploy/portainer.mjs wait-healthy
          '''
        }
        script { currentBuild.description = "${env.IMAGE_TAG} deployed" }
      }
      post {
        failure {
          echo "The deployment of ${env.IMAGE_TAG} failed, or /health did not report it. Nothing goes back by itself: read deploy/README.md, Rollback, before the next step."
        }
        always {
          deleteDir()
        }
      }
    }
  }
}
