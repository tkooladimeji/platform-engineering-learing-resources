#!/usr/bin/env ruby
# frozen_string_literal: true

require 'json'
require 'open3'
require 'pathname'
require 'yaml'

def check(condition, message)
  abort "Bootstrap refused: #{message}" unless condition
end

def fields(value, allowed, location)
  check(value.is_a?(Hash) && (value.keys - allowed).empty?,
        "#{location} must be a mapping with only #{allowed.join(', ')}")
end

def git(checkout, *arguments, failure: nil)
  output, error, status = Open3.capture3('git', '-C', checkout, *arguments)
  check(status.success?, "#{failure || "git #{arguments.first} failed"}: #{error.strip}")
  output
end

if __FILE__ == $PROGRAM_NAME
  check(ARGV.length == 1, 'usage: ruby scripts/render-stockroom-bootstrap.rb APP_CHECKOUT')
  pointer = JSON.parse(File.read(File.join(__dir__, '../gitops/argocd/bootstrap.json')))
  revision = pointer.fetch('revision')
  check(/\A[0-9a-f]{40}\z/.match?(revision), 'set the reviewed full commit SHA in bootstrap.json first')
  checkout = File.expand_path(ARGV.first)
  check(git(checkout, 'cat-file', '-t', revision).strip == 'commit', 'revision must identify a commit')
  deployment_revision = nil

  applications = pointer.fetch('services').map do |service|
    file = "#{pointer.fetch('path')}/#{service}.yaml"
    text = git(checkout, 'show', "#{revision}:#{file}")
    check(YAML.parse_stream(text).children.length == 1, "#{file} must contain exactly one document")
    app = YAML.safe_load(text, permitted_classes: [], permitted_symbols: [], aliases: false)
    fields(app, %w[apiVersion kind metadata spec], file)
    check(app['apiVersion'] == 'argoproj.io/v1alpha1' && app['kind'] == 'Application',
          "#{file} must be an Application, never a parent, project or other Kubernetes object")
    metadata = app['metadata']
    fields(metadata, %w[name namespace], "#{file} metadata")
    check(metadata == { 'name' => "stockroom-#{service}", 'namespace' => 'argocd' },
          "#{file} must use its fixed name and argocd namespace, without finalizers or annotations")
    spec = app['spec']
    fields(spec, %w[project source destination syncPolicy], "#{file} spec")
    check(spec['project'] == 'stockroom', "#{file} must use the stockroom project")
    check(spec['destination'] == { 'server' => 'https://kubernetes.default.svc', 'namespace' => 'stockroom' },
          "#{file} may only target in-cluster stockroom")
    policy = { 'syncOptions' => ['FailOnSharedResource=true'] }
    source = spec['source']
    fields(source, %w[repoURL targetRevision path helm], "#{file} source")
    check(source['repoURL'] == pointer.fetch('repoURL') && source['path'] == "helm/#{service}",
          "#{file} must render its own chart from the approved repository, not child Applications")
    chart_revision = source['targetRevision']
    if chart_revision == 'gitops-dev'
      policy['automated'] = { 'enabled' => true, 'prune' => false, 'selfHeal' => true }
      check(spec['syncPolicy'] == policy,
            "#{file} gitops-dev requires exactly enabled:true, prune:false, selfHeal:true and FailOnSharedResource=true")
      # Validate one fetched snapshot, but leave the emitted Application branch-tracking.
      deployment_revision ||= git(checkout, 'rev-parse', '--verify',
                                 'refs/remotes/origin/gitops-dev^{commit}',
                                 failure: 'fetch the initialized branch into refs/remotes/origin/gitops-dev first').strip
      chart_revision = deployment_revision
    else
      check(chart_revision.is_a?(String) && /\A[0-9a-f]{40}\z/.match?(chart_revision),
            "#{file} chart targetRevision must be gitops-dev with the exact automatic policy or a full reviewed manual commit SHA")
      check(!spec.key?('syncPolicy') || spec['syncPolicy'] == policy,
            "#{file} pinned commits must remain manual without pruning, automated sync or destructive options")
      check(git(checkout, 'cat-file', '-t', chart_revision).strip == 'commit',
            "#{file} chart targetRevision must identify a commit")
    end
    spec['syncPolicy'] = policy
    helm = source['helm']
    fields(helm, %w[releaseName valueFiles skipTests], "#{file} helm")
    check(helm['releaseName'] == service && helm['skipTests'] == true,
          "#{file} must retain the existing Helm release name and skip Helm test Pods")
    values = helm['valueFiles']
    expected_values = if service == 'frontend'
                        ['../values/frontend.yaml', '../values/aks/frontend.yaml']
                      else
                        ['../values/backend.yaml', "../values/#{service}.yaml",
                         '../values/aks/backend.yaml']
                      end
    expected_values << '../values/aks/cosmos.yaml' if %w[catalog inventory].include?(service)
    expected_values << "../values/aks/images/#{service}.yaml"
    check(values == expected_values, "#{file} must retain the exact ordered local valueFiles with immutable images last")
    values.each do |value|
      check(value.is_a?(String) && /\A[.a-zA-Z0-9_\/-]+\.ya?ml\z/.match?(value),
            "#{file} value files must be explicit local YAML paths, not URLs or globs")
      resolved = Pathname.new(source['path']).join(value).cleanpath.to_s
      check(!resolved.start_with?('../', '/') && resolved != '..', "#{file} value path escapes the repository")
      check(git(checkout, 'cat-file', '-t', "#{chart_revision}:#{resolved}").strip == 'blob',
            "#{file} value file must exist at the chart revision: #{resolved}")
    end
    app
  end
  puts JSON.pretty_generate({ 'apiVersion' => 'v1', 'kind' => 'List', 'items' => applications })
end
