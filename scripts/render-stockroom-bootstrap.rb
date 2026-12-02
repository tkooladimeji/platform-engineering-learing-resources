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

def git(checkout, *arguments)
  output, error, status = Open3.capture3('git', '-C', checkout, *arguments)
  check(status.success?, "git #{arguments.first} failed: #{error.strip}")
  output
end

if __FILE__ == $PROGRAM_NAME
  check(ARGV.length == 1, 'usage: ruby scripts/render-stockroom-bootstrap.rb APP_CHECKOUT')
  pointer = JSON.parse(File.read(File.join(__dir__, '../gitops/argocd/bootstrap.json')))
  revision = pointer.fetch('revision')
  check(/\A[0-9a-f]{40}\z/.match?(revision), 'set the reviewed full commit SHA in bootstrap.json first')
  checkout = File.expand_path(ARGV.first)
  check(git(checkout, 'cat-file', '-t', revision).strip == 'commit', 'revision must identify a commit')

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
    check(!spec.key?('syncPolicy') || spec['syncPolicy'] == policy,
          "#{file} must be manual without pruning, automated sync, namespace creation or destructive options")
    spec['syncPolicy'] = policy

    source = spec['source']
    fields(source, %w[repoURL targetRevision path helm], "#{file} source")
    check(source['repoURL'] == pointer.fetch('repoURL') && source['path'] == "helm/#{service}",
          "#{file} must render its own chart from the approved repository, not child Applications")
    chart_revision = source['targetRevision']
    check(chart_revision.is_a?(String) && /\A[0-9a-f]{40}\z/.match?(chart_revision),
          "#{file} chart targetRevision must be a full reviewed commit SHA")
    check(git(checkout, 'cat-file', '-t', chart_revision).strip == 'commit',
          "#{file} chart targetRevision must identify a commit")
    helm = source['helm']
    fields(helm, %w[releaseName valueFiles skipTests], "#{file} helm")
    check(helm['releaseName'] == service && helm['skipTests'] == true,
          "#{file} must retain the existing Helm release name and skip Helm test Pods")
    values = helm['valueFiles']
    check(values.is_a?(Array) && !values.empty?, "#{file} must explicitly list its environment values")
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
